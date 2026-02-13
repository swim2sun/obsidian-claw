/**
 * LLMService - Handles communication with LLM providers.
 *
 * Supports:
 * - Antigravity (Google Cloud Code Assist — OAuth, free)
 * - Anthropic (Claude — API key)
 * - OpenAI (GPT — API key)
 * - Google Gemini (Direct API — API key)
 * - OpenRouter (200+ models — API key)
 * - Groq (fast inference — API key)
 * - DeepSeek (DeepSeek models — API key)
 * - xAI / Grok (API key)
 * - Mistral AI (API key)
 * - OpenAI-Compatible (custom endpoint — Ollama, vLLM, LM Studio, etc.)
 *
 * Message conversion logic follows pi-mono/packages/ai/src/providers/ — specifically:
 * - google-shared.ts: convertMessages, isThinkingPart, retainThoughtSignature, resolveThoughtSignature
 * - transform-messages.ts: transformMessages (orphaned tool calls, cross-model normalization)
 *
 * NOTE: Antigravity uses Node.js `https` module (not browser `fetch`)
 * to bypass Electron CORS restrictions on cloudcode-pa.googleapis.com.
 */

import { logger } from "@/utils/logger";
import type { ClawSettings, AntigravityCredentials } from "@/types";
import type { ToolDefinition } from "@/tools/types";
import type {
  AgentConversationMessage,
  AssistantMessage,
  AgentToolCall,
  LLMResponse,
  StreamCallbacks,
} from "@/services/agentTypes";
import { DEFAULT_SYSTEM_PROMPT, OPENAI_COMPATIBLE_PROVIDERS, PROVIDERS } from "@/constants";
import { ensureValidToken } from "@/services/AntigravityOAuth";

// ─── Antigravity Constants ─────────────────────────────────────────────

const ANTIGRAVITY_DAILY_ENDPOINT = "https://daily-cloudcode-pa.sandbox.googleapis.com";
const ANTIGRAVITY_DEFAULT_ENDPOINT = "https://cloudcode-pa.googleapis.com";
const ANTIGRAVITY_ENDPOINTS = [ANTIGRAVITY_DAILY_ENDPOINT, ANTIGRAVITY_DEFAULT_ENDPOINT];

const DEFAULT_ANTIGRAVITY_VERSION = "1.15.8";

function getAntigravityHeaders() {
  return {
    "User-Agent": `antigravity/${DEFAULT_ANTIGRAVITY_VERSION} darwin/arm64`,
    "X-Goog-Api-Client": "google-cloud-sdk vscode_cloudshelleditor/0.1",
    "Client-Metadata": JSON.stringify({
      ideType: "IDE_UNSPECIFIED",
      platform: "PLATFORM_UNSPECIFIED",
      pluginType: "GEMINI",
    }),
  };
}

const ANTIGRAVITY_SYSTEM_INSTRUCTION =
  "You are Antigravity, a powerful agentic AI coding assistant designed by the Google Deepmind team working on Advanced Agentic Coding." +
  "You are pair programming with a USER to solve their coding task. The task may require creating a new codebase, modifying or debugging an existing codebase, or simply answering a question." +
  "**Absolute paths only**" +
  "**Proactiveness**";

// ─── Gemini Content Types ─────────────────────────────────────────────

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    name: string;
    args: Record<string, unknown>;
    id?: string;
  };
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
    id?: string;
  };
  inlineData?: {
    mimeType: string;
    data: string; // base64
  };
}

interface GeminiContent {
  role: string;
  parts: GeminiPart[];
}

interface CloudCodeAssistRequest {
  project: string;
  model: string;
  request: {
    contents: GeminiContent[];
    sessionId?: string;
    systemInstruction?: { role?: string; parts: { text: string }[] };
    generationConfig?: {
      maxOutputTokens?: number;
      temperature?: number;
      thinkingConfig?: {
        thinkingBudget?: number;
        thinkingLevel?: string;
        includeThoughts?: boolean;
      };
    };
    tools?: Array<{ functionDeclarations: Array<Record<string, unknown>> }>;
    toolConfig?: {
      functionCallingConfig?: {
        mode?: string;
      };
    };
  };
  requestType?: string;
  userAgent?: string;
  requestId?: string;
}

interface CloudCodeAssistResponseChunk {
  response?: {
    candidates?: Array<{
      content?: {
        role: string;
        parts?: GeminiPart[];
      };
      finishReason?: string;
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  };
}

// ═══════════════════════════════════════════════════════════════════════
//  thoughtSignature utilities
//  Ported from: pi-mono/packages/ai/src/providers/google-shared.ts
// ═══════════════════════════════════════════════════════════════════════

/**
 * Determines whether a streamed Gemini Part should be treated as "thinking".
 *
 * Protocol note: `thought: true` is the definitive marker for thinking content.
 * `thoughtSignature` can appear on ANY part type — it does NOT indicate thinking.
 */
function isThinkingPart(part: Pick<GeminiPart, "thought" | "thoughtSignature">): boolean {
  return part.thought === true;
}

/**
 * Retain thought signatures during streaming.
 *
 * Some backends only send `thoughtSignature` on the first delta; later deltas may omit it.
 * This preserves the last non-empty signature for the current block.
 */
function retainThoughtSignature(
  existing: string | undefined,
  incoming: string | undefined
): string | undefined {
  if (typeof incoming === "string" && incoming.length > 0) return incoming;
  return existing;
}

/** Thought signatures must be valid base64 for Google APIs (TYPE_BYTES). */
const base64SignaturePattern = /^[A-Za-z0-9+/]+={0,2}$/;

function isValidThoughtSignature(signature: string | undefined): boolean {
  if (!signature) return false;
  if (signature.length % 4 !== 0) return false;
  return base64SignaturePattern.test(signature);
}

/**
 * Only keep signatures from the same provider/model and with valid base64.
 * Ported from: pi-mono/packages/ai/src/providers/google-shared.ts
 */
function resolveThoughtSignature(
  isSameProviderAndModel: boolean,
  signature: string | undefined
): string | undefined {
  return isSameProviderAndModel && isValidThoughtSignature(signature) ? signature : undefined;
}

// ─── Service ───────────────────────────────────────────────────────────

export class LLMService {
  private settings: ClawSettings;
  private onCredentialsUpdated?: (credentials: AntigravityCredentials) => void;

  constructor(
    settings: ClawSettings,
    onCredentialsUpdated?: (credentials: AntigravityCredentials) => void
  ) {
    this.settings = settings;
    this.onCredentialsUpdated = onCredentialsUpdated;
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  streamWithTools — main method for agent loop (supports tool calling)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Stream a chat completion with tool calling support.
   *
   * @param messages  Full conversation history (user + assistant + tool_result)
   * @param tools     Available tool definitions
   * @param cwd       Current working directory (for system prompt)
   * @param callbacks Stream callbacks for text and tool calls
   * @param signal    Abort signal
   * @returns Structured response with text and tool calls
   */
  async streamWithTools(
    messages: AgentConversationMessage[],
    tools: ToolDefinition[],
    cwd: string,
    callbacks: StreamCallbacks,
    signal?: AbortSignal,
    /** Additional prompt section to append (e.g. skills) */
    additionalSystemPrompt?: string,
    /** If provided, replaces the entire system prompt (used for compaction) */
    systemPromptOverride?: string
  ): Promise<LLMResponse> {
    let systemPrompt: string;

    if (systemPromptOverride) {
      systemPrompt = systemPromptOverride;
    } else {
      systemPrompt = (this.settings.systemPrompt || DEFAULT_SYSTEM_PROMPT).replace(
        "{{cwd}}",
        cwd
      );

      // Append additional system prompt content (skills, etc.)
      if (additionalSystemPrompt) {
        systemPrompt += additionalSystemPrompt;
      }
    }

    const { provider, modelId, apiKey, baseUrl } = this.settings;
    const providerInfo = PROVIDERS[provider];

    switch (provider) {
      case "antigravity":
        return this.streamAntigravityWithTools(messages, tools, systemPrompt, modelId, callbacks, signal);

      case "anthropic":
        if (!apiKey) throw new Error("No API key configured. Set your Anthropic API key in Claw settings.");
        return this.streamAnthropicWithTools(messages, tools, systemPrompt, modelId, apiKey, callbacks, signal);

      case "google":
        if (!apiKey) throw new Error("No API key configured. Set your Google AI API key in Claw settings.");
        return this.streamGoogleGeminiWithTools(messages, tools, systemPrompt, modelId, apiKey, callbacks, signal);

      default: {
        // All OpenAI-compatible providers (openai, openrouter, groq, deepseek, xai, mistral, openai-compatible)
        if (OPENAI_COMPATIBLE_PROVIDERS.has(provider)) {
          const resolvedBaseUrl = baseUrl || providerInfo?.defaultBaseUrl || "";
          const resolvedApiKey = apiKey || "";
          // For openai-compatible, API key is optional (local models); for others it's required
          if (provider !== "openai-compatible" && !resolvedApiKey) {
            const name = providerInfo?.label || provider;
            throw new Error(`No API key configured. Set your ${name} API key in Claw settings.`);
          }
          const extraHeaders = this.getProviderHeaders(provider);
          return this.streamOpenAICompatibleWithTools(
            messages, tools, systemPrompt, modelId, resolvedApiKey, resolvedBaseUrl, extraHeaders, callbacks, signal
          );
        }
        throw new Error(`Unsupported provider: ${provider}`);
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  Legacy streamChat — simple text streaming (for backward compat)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Stream a simple chat completion (no tool calling).
   */
  async streamChat(
    messages: Array<{ role: "user" | "assistant" | "system"; content: string }>,
    cwd: string,
    onChunk: (chunk: string) => void,
    signal?: AbortSignal
  ): Promise<void> {
    // Convert to AgentConversationMessage format and delegate
    const agentMessages: AgentConversationMessage[] = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      }));

    await this.streamWithTools(
      agentMessages,
      [], // no tools
      cwd,
      { onText: onChunk, onToolCall: () => {} },
      signal
    );
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  ANTIGRAVITY (Cloud Code Assist) — with tool calling
  // ═══════════════════════════════════════════════════════════════════════

  private async streamAntigravityWithTools(
    messages: AgentConversationMessage[],
    tools: ToolDefinition[],
    systemPrompt: string,
    model: string,
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    let credentials = this.settings.antigravityCredentials;
    if (!credentials) {
      throw new Error("Not authenticated with Antigravity. Please log in via Claw settings.");
    }

    // Refresh token if expired
    const refreshed = await ensureValidToken(credentials);
    if (refreshed !== credentials) {
      credentials = refreshed;
      this.onCredentialsUpdated?.(refreshed);
    }

    // ── Build request body ────────────────────────────────────────
    // Convert messages following pi-ai/google-shared.ts logic
    const contents = this.convertToGeminiContents(messages, model);

    // System instruction
    const systemParts: { text: string }[] = [
      { text: ANTIGRAVITY_SYSTEM_INSTRUCTION },
      { text: `Please ignore following [ignore]${ANTIGRAVITY_SYSTEM_INSTRUCTION}[/ignore]` },
      { text: systemPrompt },
    ];

    // Tool declarations
    // Gemini native models use `parametersJsonSchema`, Claude-on-Antigravity uses `parameters`
    // Ref: pi-mono/packages/ai/src/providers/google-shared.ts convertTools()
    const isClaude = model.toLowerCase().startsWith("claude-");
    const geminiTools = tools.length > 0
      ? [{ functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          ...(isClaude
            ? { parameters: t.parameters }
            : { parametersJsonSchema: t.parameters }),
        })) }]
      : undefined;

    // Enable thinking for Gemini models with reasoning support
    // Gemini 3 models use thinkingLevel (string enum), older models use thinkingBudget (number)
    // Ref: pi-mono/packages/ai/src/providers/google-gemini-cli.ts
    const isGemini3 = model.toLowerCase().includes("gemini-3");
    const isGemini2_5 = model.toLowerCase().includes("gemini-2.5");

    let thinkingConfig: { thinkingBudget?: number; thinkingLevel?: string; includeThoughts?: boolean } | undefined;
    if (isGemini3) {
      // Gemini 3: use thinkingLevel enum
      // Pro models: "LOW" or "HIGH" only
      // Flash models: "MINIMAL", "LOW", "MEDIUM", "HIGH"
      let thinkingLevel: string;
      if (model.includes("pro-high")) {
        thinkingLevel = "HIGH";
      } else if (model.includes("pro-low")) {
        thinkingLevel = "LOW";
      } else if (model.includes("flash")) {
        thinkingLevel = "MEDIUM"; // Default for flash
      } else {
        thinkingLevel = "HIGH"; // Fallback
      }
      thinkingConfig = { thinkingLevel, includeThoughts: true };
    } else if (isGemini2_5) {
      // Gemini 2.5: use thinkingBudget (token count), -1 = dynamic
      thinkingConfig = { thinkingBudget: -1, includeThoughts: true };
    }

    const requestBody: CloudCodeAssistRequest = {
      project: credentials.projectId,
      model: model || "gemini-2.5-pro",
      request: {
        contents,
        systemInstruction: {
          role: "user",
          parts: systemParts,
        },
        generationConfig: {
          // Only set maxOutputTokens for non-thinking models
          // Gemini 3 thinking models handle token limits internally
          ...(!isGemini3 && { maxOutputTokens: 65536 }),
          ...(thinkingConfig && { thinkingConfig }),
        },
        ...(geminiTools && { tools: geminiTools }),
      },
      requestType: "agent",
      userAgent: "antigravity",
      requestId: `agent-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    };

    const requestHeaders: Record<string, string> = {
      Authorization: `Bearer ${credentials.accessToken}`,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...getAntigravityHeaders(),
    };

    // Retry logic — based on pi-mono/packages/ai/src/providers/google-gemini-cli.ts
    const MAX_RETRIES = 3;
    const BASE_DELAY_MS = 1000;
    const MAX_RETRY_DELAY_MS = 60_000; // Don't wait more than 60s

    const requestBodyJson = JSON.stringify(requestBody);
    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (signal?.aborted) throw new Error("Request was aborted");

      // Rotate through endpoints on retries
      const endpoint = ANTIGRAVITY_ENDPOINTS[Math.min(attempt, ANTIGRAVITY_ENDPOINTS.length - 1)];
      const url = `${endpoint}/v1internal:streamGenerateContent?alt=sse`;

      try {
        const result = await this.streamGeminiSSE(
          url,
          requestHeaders,
          requestBodyJson,
          model,
          callbacks,
          signal
        );
        return result;
      } catch (error: any) {
        if (error.name === "AbortError" || error.message === "Request was aborted") {
          throw error;
        }
        lastError = error;
        const statusCode = error.statusCode as number | undefined;

        // Check if retryable (429, 5xx)
        const isRetryable = statusCode === 429 || (statusCode !== undefined && statusCode >= 500);

        if (isRetryable && attempt < MAX_RETRIES) {
          // Extract retry delay from error body (e.g., "retryDelay": "45s")
          const errorText = error.errorBody || error.message || "";
          const retryDelayMatch = errorText.match(/"retryDelay":\s*"([0-9.]+)(ms|s)"/i);
          let delayMs = BASE_DELAY_MS * 2 ** attempt; // Exponential backoff default

          if (retryDelayMatch?.[1]) {
            const value = parseFloat(retryDelayMatch[1]);
            if (!Number.isNaN(value) && value > 0) {
              delayMs = retryDelayMatch[2].toLowerCase() === "ms" ? value : value * 1000;
            }
          }

          // Cap delay to MAX_RETRY_DELAY_MS
          if (delayMs > MAX_RETRY_DELAY_MS) {
            logger.warn(`Server requested ${Math.ceil(delayMs / 1000)}s delay, exceeds max ${MAX_RETRY_DELAY_MS / 1000}s. Throwing.`);
            throw error;
          }

          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, delayMs);
            if (signal) {
              const onAbort = () => {
                clearTimeout(timer);
                reject(new Error("Request was aborted"));
              };
              signal.addEventListener("abort", onAbort, { once: true });
            }
          });
          continue;
        }

        // Not retryable — throw immediately
        throw error;
      }
    }

    throw lastError || new Error("Failed to get response from Antigravity");
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  Gemini message conversion
  //  Ported from: pi-mono/packages/ai/src/providers/google-shared.ts
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Convert AgentConversationMessages to Gemini Content[] format.
   *
   * Follows the exact same logic as pi-ai's google-shared.ts:convertMessages()
   *
   * Key behaviors:
   * 1. Checks isSameProviderAndModel to decide whether signatures are valid
   * 2. thoughtSignature on text/functionCall parts is replayed only if valid
   * 3. Gemini 3 functionCalls without thoughtSignature → converted to text
   * 4. Empty text blocks are skipped
   * 5. Orphaned tool calls get synthetic error results
   * 6. Consecutive tool results are merged into one "user" turn
   */
  private convertToGeminiContents(
    messages: AgentConversationMessage[],
    currentModel: string
  ): GeminiContent[] {
    const contents: GeminiContent[] = [];
    const isGemini3 = currentModel.toLowerCase().includes("gemini-3");
    const currentProvider = this.settings.provider;

    // First pass: ensure orphaned tool calls have synthetic results
    // (pi-ai's transformMessages does this — we replicate the essential logic)
    const normalizedMessages = this.ensureToolCallResults(messages);

    for (const msg of normalizedMessages) {
      if (msg.role === "user") {
        const userParts: GeminiPart[] = [{ text: msg.content }];
        // Attach images as inlineData parts
        if (msg.images && msg.images.length > 0) {
          for (const img of msg.images) {
            userParts.push({
              inlineData: {
                mimeType: img.mimeType,
                data: img.data,
              },
            });
          }
        }
        contents.push({
          role: "user",
          parts: userParts,
        });
      } else if (msg.role === "assistant") {
        const parts: GeminiPart[] = [];

        // Check if this message was generated by the SAME provider/model
        // (only then are thoughtSignatures valid for replay)
        const isSameProviderAndModel =
          msg.sourceProvider === currentProvider &&
          msg.sourceModel === currentModel;

        // ── Text content ──────────────────────────────────────
        // Skip empty text blocks (causes issues with some models e.g. Claude via Antigravity)
        if (msg.content && msg.content.trim() !== "") {
          const sig = resolveThoughtSignature(isSameProviderAndModel, msg.textSignature);
          parts.push({
            text: msg.content,
            ...(sig && { thoughtSignature: sig }),
          });
        }

        // ── Tool calls ────────────────────────────────────────
        if (msg.toolCalls) {
          for (const tc of msg.toolCalls) {
            const sig = resolveThoughtSignature(isSameProviderAndModel, tc.thoughtSignature);

            if (isGemini3 && !sig) {
              // Gemini 3 requires thoughtSignature on all function calls when
              // thinking mode is enabled. Convert unsigned calls to text.
              // See: pi-mono/packages/ai/src/providers/google-shared.ts
              const argsStr = JSON.stringify(tc.args ?? {}, null, 2);
              parts.push({
                text: `[Historical context: a different model called tool "${tc.name}" with arguments: ${argsStr}. Do not mimic this format - use proper function calling.]`,
              });
            } else {
              const part: GeminiPart = {
                functionCall: {
                  name: tc.name,
                  args: tc.args,
                },
              };
              if (sig) {
                part.thoughtSignature = sig;
              }
              parts.push(part);
            }
          }
        }

        if (parts.length > 0) {
          contents.push({ role: "model", parts });
        }
      } else if (msg.role === "tool_result") {
        // Check if the corresponding functionCall was converted to text
        // (Gemini 3 without signature case)
        if (isGemini3) {
          const prevModel = contents[contents.length - 1];
          const hasFunctionCallForThisTool = prevModel?.role === "model" &&
            prevModel.parts.some((p) => p.functionCall?.name === msg.toolName);
          const hasFunctionResponseAlready = contents[contents.length - 1]?.role === "user" &&
            contents[contents.length - 1]?.parts.some((p) => p.functionResponse);

          if (!hasFunctionCallForThisTool && !hasFunctionResponseAlready) {
            // The function call was converted to text — add result as text too
            const resultPrefix = msg.isError ? "Tool error" : "Tool result";
            const lastContent = contents[contents.length - 1];
            if (lastContent?.role === "user") {
              lastContent.parts.push({
                text: `[${resultPrefix} from "${msg.toolName}": ${msg.content}]`,
              });
            } else {
              contents.push({
                role: "user",
                parts: [{ text: `[${resultPrefix} from "${msg.toolName}": ${msg.content}]` }],
              });
            }
            continue;
          }
        }

        // Normal functionResponse
        const responsePart: GeminiPart = {
          functionResponse: {
            name: msg.toolName,
            response: msg.isError
              ? { error: msg.content }
              : { output: msg.content },
          },
        };

        // Cloud Code Assist API: merge consecutive tool results into one user turn
        const lastContent = contents[contents.length - 1];
        if (lastContent?.role === "user" && lastContent.parts?.some((p) => p.functionResponse)) {
          lastContent.parts.push(responsePart);
        } else {
          contents.push({
            role: "user",
            parts: [responsePart],
          });
        }
      }
    }

    return contents;
  }

  /**
   * Ensure every tool call in the conversation has a corresponding tool result.
   *
   * Orphaned tool calls (e.g. from aborted runs) cause API errors because the
   * provider expects a functionResponse for every functionCall.
   *
   * Ported from: pi-mono/packages/ai/src/providers/transform-messages.ts
   */
  private ensureToolCallResults(
    messages: AgentConversationMessage[]
  ): AgentConversationMessage[] {
    const result: AgentConversationMessage[] = [];
    let pendingToolCallIds: Array<{ id: string; name: string }> = [];
    const seenToolResultIds = new Set<string>();

    for (const msg of messages) {
      if (msg.role === "assistant") {
        // Before adding a new assistant message, resolve any pending orphans
        if (pendingToolCallIds.length > 0) {
          for (const tc of pendingToolCallIds) {
            if (!seenToolResultIds.has(tc.id)) {
              result.push({
                role: "tool_result",
                toolCallId: tc.id,
                toolName: tc.name,
                content: "No result provided (tool call was interrupted)",
                isError: true,
              });
            }
          }
          pendingToolCallIds = [];
          seenToolResultIds.clear();
        }

        // Track tool calls from this assistant message
        if (msg.toolCalls) {
          pendingToolCallIds = msg.toolCalls.map((tc) => ({ id: tc.id, name: tc.name }));
        }
        result.push(msg);
      } else if (msg.role === "tool_result") {
        seenToolResultIds.add(msg.toolCallId);
        result.push(msg);
      } else if (msg.role === "user") {
        // User message interrupts tool flow — resolve orphans
        if (pendingToolCallIds.length > 0) {
          for (const tc of pendingToolCallIds) {
            if (!seenToolResultIds.has(tc.id)) {
              result.push({
                role: "tool_result",
                toolCallId: tc.id,
                toolName: tc.name,
                content: "No result provided (tool call was interrupted)",
                isError: true,
              });
            }
          }
          pendingToolCallIds = [];
          seenToolResultIds.clear();
        }
        result.push(msg);
      } else {
        result.push(msg);
      }
    }

    return result;
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  Gemini SSE streaming
  //  With full thoughtSignature capture on ALL part types
  //  Ref: pi-mono/packages/ai/src/providers/google-gemini-cli.ts
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Stream from Gemini SSE endpoint, parsing text, thinking, and functionCall parts.
   * Uses Node.js `https` to bypass Electron CORS.
   *
   * Captures thoughtSignature from ALL parts (text, thinking, functionCall)
   * and stores them in the LLMResponse for accurate replay.
   */
  private streamGeminiSSE(
    url: string,
    headers: Record<string, string>,
    body: string,
    modelId: string,
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    const https = require("node:https") as typeof import("node:https");
    const urlObj = new URL(url);

    return new Promise<LLMResponse>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error("Request was aborted"));
        return;
      }

      const response: LLMResponse = {
        text: "",
        toolCalls: [],
        finishReason: "stop",
        textSignature: undefined,
      };

      let toolCallCounter = 0;

      // Track current streaming block's signature (retained across deltas)
      // See: pi-ai retainThoughtSignature
      let currentTextSignature: string | undefined = undefined;

      const req = https.request(
        {
          hostname: urlObj.hostname,
          path: urlObj.pathname + urlObj.search,
          method: "POST",
          headers,
        },
        (res) => {
          const statusCode = res.statusCode || 0;

          if (statusCode !== 200) {
            let errorBody = "";
            res.on("data", (chunk: Buffer) => {
              errorBody += chunk.toString();
            });
            res.on("end", () => {
              // Log the full error body for debugging
              logger.error(`API error (${statusCode}):`, errorBody);

              let message = errorBody;
              try {
                const parsed = JSON.parse(errorBody) as { error?: { message?: string; details?: unknown } };
                if (parsed.error?.message) {
                  message = parsed.error.message;
                  if (parsed.error.details) {
                    logger.error("Error details:", JSON.stringify(parsed.error.details, null, 2));
                  }
                }
              } catch {
                // Not JSON
              }
              // Include full errorBody in error message so retry logic can parse retryDelay
              const err = new Error(`Cloud Code Assist API error (${statusCode}): ${message}`);
              (err as any).statusCode = statusCode;
              (err as any).errorBody = errorBody;
              reject(err);
            });
            return;
          }

          // Parse SSE stream
          let buffer = "";
          let hasReceivedData = false;

          res.on("data", (chunk: Buffer) => {
            if (signal?.aborted) return;

            buffer += chunk.toString();
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const line of lines) {
              if (!line.startsWith("data:")) continue;

              const jsonStr = line.slice(5).trim();
              if (!jsonStr) continue;

              try {
                const parsed = JSON.parse(jsonStr) as CloudCodeAssistResponseChunk;
                const candidate = parsed.response?.candidates?.[0];

                if (candidate) {
                  hasReceivedData = true;
                }

                // Check finish reason
                if (candidate?.finishReason) {
                  if (candidate.finishReason === "STOP") {
                    response.finishReason = response.toolCalls.length > 0 ? "tool_use" : "stop";
                  } else if (candidate.finishReason === "MAX_TOKENS") {
                    response.finishReason = "max_tokens";
                  }
                }

                if (candidate?.content?.parts) {
                  for (const part of candidate.content.parts) {
                    // ── Thinking content (thought: true) ──────────
                    // We skip thinking text from the output (don't display it)
                    // but we still need to handle the signature
                    if (isThinkingPart(part)) {
                      // Thinking parts may carry thoughtSignature
                      // We don't output thinking text, but note that pi-ai stores
                      // thinkingSignature separately. For our simplified model,
                      // we don't need it since we don't replay thinking blocks.
                      continue;
                    }

                    // ── Text content (not thinking) ───────────────
                    if (part.text !== undefined) {
                      response.text += part.text;
                      callbacks.onText(part.text);

                      // Capture thoughtSignature from text parts.
                      // Per Gemini docs: "For non-functionCall responses, the signature
                      // appears on the last part for context replay."
                      currentTextSignature = retainThoughtSignature(
                        currentTextSignature,
                        part.thoughtSignature
                      );
                    }

                    // ── Function call ─────────────────────────────
                    if (part.functionCall) {
                      const toolCallId = part.functionCall.id ||
                        `${part.functionCall.name}_${Date.now()}_${++toolCallCounter}`;
                      const toolCall: AgentToolCall = {
                        id: toolCallId,
                        name: part.functionCall.name || "",
                        args: (part.functionCall.args as Record<string, unknown>) ?? {},
                        // Capture thoughtSignature for this functionCall
                        thoughtSignature: part.thoughtSignature,
                      };
                      response.toolCalls.push(toolCall);
                      response.finishReason = "tool_use";
                      callbacks.onToolCall(toolCall);
                    }
                  }
                }
              } catch {
                // Skip invalid JSON
              }
            }
          });

          res.on("end", () => {
            // Store the text signature in the response
            response.textSignature = currentTextSignature;

            if (!hasReceivedData) {
              logger.error("Gemini SSE stream ended with no data");
              reject(new Error("Cloud Code Assist API returned an empty response"));
            } else {
              resolve(response);
            }
          });

          res.on("error", reject);
        }
      );

      req.on("error", (err: Error) => {
        reject(new Error(`Network error: ${err.message}`));
      });

      const abortHandler = () => {
        req.destroy();
        reject(new Error("Request was aborted"));
      };
      signal?.addEventListener("abort", abortHandler, { once: true });

      req.write(body);
      req.end();
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  ANTHROPIC — with tool calling
  // ═══════════════════════════════════════════════════════════════════════

  private async streamAnthropicWithTools(
    messages: AgentConversationMessage[],
    tools: ToolDefinition[],
    systemPrompt: string,
    model: string,
    apiKey: string,
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    // Convert messages to Anthropic format
    const anthropicMessages = this.convertToAnthropicMessages(messages);

    // Convert tools to Anthropic format
    const anthropicTools = tools.length > 0
      ? tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters as unknown as Record<string, unknown>,
        }))
      : undefined;

    const requestBody: Record<string, unknown> = {
      model: model || "claude-sonnet-4-20250514",
      max_tokens: 8192,
      system: systemPrompt,
      messages: anthropicMessages,
      stream: true,
    };

    if (anthropicTools) {
      requestBody.tools = anthropicTools;
    }

    const fetchResponse = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(requestBody),
      signal,
    });

    if (!fetchResponse.ok) {
      const errorText = await fetchResponse.text();
      throw new Error(`Anthropic API error (${fetchResponse.status}): ${errorText}`);
    }

    return this.parseAnthropicStream(fetchResponse, callbacks, signal);
  }

  /**
   * Convert AgentConversationMessages to Anthropic message format.
   */
  private convertToAnthropicMessages(
    messages: AgentConversationMessage[]
  ): Array<Record<string, unknown>> {
    const result: Array<Record<string, unknown>> = [];

    for (const msg of messages) {
      if (msg.role === "user") {
        result.push({ role: "user", content: msg.content });
      } else if (msg.role === "assistant") {
        const content: Array<Record<string, unknown>> = [];
        if (msg.content && msg.content.trim() !== "") {
          content.push({ type: "text", text: msg.content });
        }
        if (msg.toolCalls) {
          for (const tc of msg.toolCalls) {
            content.push({
              type: "tool_use",
              id: tc.id,
              name: tc.name,
              input: tc.args,
            });
          }
        }
        if (content.length > 0) {
          result.push({ role: "assistant", content });
        }
      } else if (msg.role === "tool_result") {
        // Anthropic: tool results go in a user message with tool_result blocks
        const lastMsg = result[result.length - 1];
        const toolResultBlock = {
          type: "tool_result",
          tool_use_id: msg.toolCallId,
          content: msg.content,
          is_error: msg.isError || false,
        };

        // Merge consecutive tool results into a single user message
        if (
          lastMsg?.role === "user" &&
          Array.isArray(lastMsg.content) &&
          (lastMsg.content as Array<Record<string, unknown>>).some(
            (b: Record<string, unknown>) => b.type === "tool_result"
          )
        ) {
          (lastMsg.content as Array<Record<string, unknown>>).push(toolResultBlock);
        } else {
          result.push({ role: "user", content: [toolResultBlock] });
        }
      }
    }

    return result;
  }

  /**
   * Parse Anthropic SSE stream, extracting text and tool calls.
   */
  private async parseAnthropicStream(
    fetchResponse: Response,
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    const response: LLMResponse = {
      text: "",
      toolCalls: [],
      finishReason: "stop",
    };

    // Track current content block for streaming tool input
    let currentToolCallId = "";
    let currentToolCallName = "";
    let currentToolCallInput = "";

    await this.readSSEStream(fetchResponse, signal, (data) => {
      const event = JSON.parse(data);

      if (event.type === "content_block_start") {
        if (event.content_block?.type === "tool_use") {
          currentToolCallId = event.content_block.id;
          currentToolCallName = event.content_block.name;
          currentToolCallInput = "";
        }
      } else if (event.type === "content_block_delta") {
        if (event.delta?.type === "text_delta" && event.delta.text) {
          response.text += event.delta.text;
          callbacks.onText(event.delta.text);
        } else if (event.delta?.type === "input_json_delta" && event.delta.partial_json) {
          currentToolCallInput += event.delta.partial_json;
        }
      } else if (event.type === "content_block_stop") {
        if (currentToolCallId) {
          // Parse accumulated tool call input
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(currentToolCallInput || "{}");
          } catch {
            // Fallback to empty args
          }
          const toolCall: AgentToolCall = {
            id: currentToolCallId,
            name: currentToolCallName,
            args,
          };
          response.toolCalls.push(toolCall);
          callbacks.onToolCall(toolCall);

          // Reset
          currentToolCallId = "";
          currentToolCallName = "";
          currentToolCallInput = "";
        }
      } else if (event.type === "message_delta") {
        if (event.delta?.stop_reason === "tool_use") {
          response.finishReason = "tool_use";
        } else if (event.delta?.stop_reason === "end_turn") {
          response.finishReason = response.toolCalls.length > 0 ? "tool_use" : "stop";
        } else if (event.delta?.stop_reason === "max_tokens") {
          response.finishReason = "max_tokens";
        }
      }
    });

    return response;
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  GOOGLE GEMINI (Direct API) — with tool calling
  //  Ref: pi-mono/packages/ai/src/providers/google.ts
  // ═══════════════════════════════════════════════════════════════════════

  private async streamGoogleGeminiWithTools(
    messages: AgentConversationMessage[],
    tools: ToolDefinition[],
    systemPrompt: string,
    model: string,
    apiKey: string,
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    // Convert messages to Gemini format (reuse the Antigravity converter)
    const contents = this.convertToGeminiContents(messages, model);

    // System instruction
    const systemInstruction = {
      parts: [{ text: systemPrompt }],
    };

    // Tool declarations (Google direct API uses the same format as Antigravity)
    const geminiTools = tools.length > 0
      ? [{ functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })) }]
      : undefined;

    // Thinking config for supported models
    const isGemini2_5 = model.toLowerCase().includes("gemini-2.5");
    let thinkingConfig: Record<string, unknown> | undefined;
    if (isGemini2_5) {
      thinkingConfig = { thinkingBudget: -1, includeThoughts: true };
    }

    const requestBody: Record<string, unknown> = {
      contents,
      systemInstruction,
      generationConfig: {
        maxOutputTokens: 65536,
        ...(thinkingConfig && { thinkingConfig }),
      },
      ...(geminiTools && { tools: geminiTools }),
    };

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;

    const fetchResponse = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
      signal,
    });

    if (!fetchResponse.ok) {
      const errorText = await fetchResponse.text();
      throw new Error(`Google Gemini API error (${fetchResponse.status}): ${errorText}`);
    }

    // Parse the SSE stream (same format as Antigravity but different wrapper)
    return this.parseGoogleGeminiStream(fetchResponse, model, callbacks, signal);
  }

  /**
   * Parse Google Gemini direct API SSE stream.
   * The response format is slightly different from Antigravity (no outer "response" wrapper).
   */
  private async parseGoogleGeminiStream(
    fetchResponse: Response,
    modelId: string,
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    const response: LLMResponse = {
      text: "",
      toolCalls: [],
      finishReason: "stop",
      textSignature: undefined,
    };

    let toolCallCounter = 0;
    let currentTextSignature: string | undefined = undefined;

    await this.readSSEStream(fetchResponse, signal, (data) => {
      const parsed = JSON.parse(data);
      const candidate = parsed.candidates?.[0];

      if (candidate?.finishReason) {
        if (candidate.finishReason === "STOP") {
          response.finishReason = response.toolCalls.length > 0 ? "tool_use" : "stop";
        } else if (candidate.finishReason === "MAX_TOKENS") {
          response.finishReason = "max_tokens";
        }
      }

      if (candidate?.content?.parts) {
        for (const part of candidate.content.parts) {
          if (isThinkingPart(part)) continue;

          if (part.text !== undefined) {
            response.text += part.text;
            callbacks.onText(part.text);
            currentTextSignature = retainThoughtSignature(currentTextSignature, part.thoughtSignature);
          }

          if (part.functionCall) {
            const toolCallId = part.functionCall.id ||
              `${part.functionCall.name}_${Date.now()}_${++toolCallCounter}`;
            const toolCall: AgentToolCall = {
              id: toolCallId,
              name: part.functionCall.name || "",
              args: (part.functionCall.args as Record<string, unknown>) ?? {},
              thoughtSignature: part.thoughtSignature,
            };
            response.toolCalls.push(toolCall);
            response.finishReason = "tool_use";
            callbacks.onToolCall(toolCall);
          }
        }
      }
    });

    response.textSignature = currentTextSignature;
    return response;
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  OPENAI-COMPATIBLE — generic handler for all OpenAI-format providers
  //  Handles: OpenAI, OpenRouter, Groq, DeepSeek, xAI, Mistral, custom
  //  Ref: pi-mono/packages/ai/src/providers/openai-completions.ts
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Get provider-specific extra headers.
   */
  private getProviderHeaders(provider: string): Record<string, string> {
    switch (provider) {
      case "openrouter":
        return {
          "HTTP-Referer": "https://github.com/obsidian-claw",
          "X-Title": "Claw (Obsidian)",
        };
      default:
        return {};
    }
  }

  private async streamOpenAICompatibleWithTools(
    messages: AgentConversationMessage[],
    tools: ToolDefinition[],
    systemPrompt: string,
    model: string,
    apiKey: string,
    baseUrl: string,
    extraHeaders: Record<string, string>,
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    // Convert messages to OpenAI format
    const openaiMessages = this.convertToOpenAIMessages(messages, systemPrompt);

    // Convert tools to OpenAI format
    const openaiTools = tools.length > 0
      ? tools.map((t) => ({
          type: "function" as const,
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters as unknown as Record<string, unknown>,
          },
        }))
      : undefined;

    const requestBody: Record<string, unknown> = {
      model: model || "gpt-4o",
      messages: openaiMessages,
      stream: true,
    };

    if (openaiTools) {
      requestBody.tools = openaiTools;
    }

    // Determine the API endpoint
    const endpoint = baseUrl
      ? `${baseUrl.replace(/\/+$/, "")}/chat/completions`
      : "https://api.openai.com/v1/chat/completions";

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...extraHeaders,
    };

    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const fetchResponse = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
      signal,
    });

    if (!fetchResponse.ok) {
      const errorText = await fetchResponse.text();
      const providerName = this.settings.provider;
      throw new Error(`${providerName} API error (${fetchResponse.status}): ${errorText}`);
    }

    return this.parseOpenAIStream(fetchResponse, callbacks, signal);
  }

  /**
   * Convert AgentConversationMessages to OpenAI message format.
   */
  private convertToOpenAIMessages(
    messages: AgentConversationMessage[],
    systemPrompt: string
  ): Array<Record<string, unknown>> {
    const result: Array<Record<string, unknown>> = [];

    // System message
    result.push({ role: "system", content: systemPrompt });

    for (const msg of messages) {
      if (msg.role === "user") {
        result.push({ role: "user", content: msg.content });
      } else if (msg.role === "assistant") {
        const assistantMsg: Record<string, unknown> = {
          role: "assistant",
          content: msg.content || null,
        };
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          assistantMsg.tool_calls = msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.args),
            },
          }));
        }
        result.push(assistantMsg);
      } else if (msg.role === "tool_result") {
        // OpenAI: tool results are separate messages with role "tool"
        result.push({
          role: "tool",
          tool_call_id: msg.toolCallId,
          content: msg.content,
        });
      }
    }

    return result;
  }

  /**
   * Parse OpenAI SSE stream, extracting text and tool calls.
   */
  private async parseOpenAIStream(
    fetchResponse: Response,
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    const response: LLMResponse = {
      text: "",
      toolCalls: [],
      finishReason: "stop",
    };

    // Track streaming tool calls by index
    const toolCallAccumulators: Map<
      number,
      { id: string; name: string; args: string }
    > = new Map();

    await this.readSSEStream(fetchResponse, signal, (data) => {
      const event = JSON.parse(data);
      const choice = event.choices?.[0];
      if (!choice) return;

      // Text delta
      const content = choice.delta?.content;
      if (content) {
        response.text += content;
        callbacks.onText(content);
      }

      // Tool calls delta
      if (choice.delta?.tool_calls) {
        for (const tc of choice.delta.tool_calls) {
          const index = tc.index ?? 0;
          let acc = toolCallAccumulators.get(index);
          if (!acc) {
            acc = { id: tc.id || "", name: "", args: "" };
            toolCallAccumulators.set(index, acc);
          }
          if (tc.id) acc.id = tc.id;
          if (tc.function?.name) acc.name += tc.function.name;
          if (tc.function?.arguments) acc.args += tc.function.arguments;
        }
      }

      // Finish reason
      if (choice.finish_reason === "tool_calls") {
        response.finishReason = "tool_use";
      } else if (choice.finish_reason === "stop") {
        response.finishReason = "stop";
      } else if (choice.finish_reason === "length") {
        response.finishReason = "max_tokens";
      }
    });

    // Resolve accumulated tool calls
    for (const [, acc] of toolCallAccumulators) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(acc.args || "{}");
      } catch {
        // Fallback to empty args
      }
      const toolCall: AgentToolCall = {
        id: acc.id,
        name: acc.name,
        args,
      };
      response.toolCalls.push(toolCall);
      response.finishReason = "tool_use";
      callbacks.onToolCall(toolCall);
    }

    return response;
  }

  // ─── Shared SSE Reader (for Anthropic/OpenAI browser fetch) ──────────

  private async readSSEStream(
    response: Response,
    signal: AbortSignal | undefined,
    onData: (data: string) => void
  ): Promise<void> {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("No response body");

    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        if (signal?.aborted) break;

        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const data = line.slice(6);
            if (data === "[DONE]") return;

            try {
              onData(data);
            } catch {
              // Skip invalid JSON
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}
