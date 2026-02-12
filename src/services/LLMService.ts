/**
 * LLMService - Handles communication with LLM providers.
 *
 * Supports:
 * - Antigravity (Google Cloud Code Assist — OAuth, free)
 * - Anthropic (Claude — API key)
 * - OpenAI (GPT — API key)
 *
 * NOTE: Antigravity uses Node.js `https` module (not browser `fetch`)
 * to bypass Electron CORS restrictions on cloudcode-pa.googleapis.com.
 */

import type { PiAgentSettings, AntigravityCredentials } from "@/types";
import { DEFAULT_SYSTEM_PROMPT } from "@/constants";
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

// ─── Types ─────────────────────────────────────────────────────────────

interface ContentPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    name: string;
    args: Record<string, unknown>;
    id?: string;
  };
}

interface Content {
  role: string;
  parts: ContentPart[];
}

interface CloudCodeAssistRequest {
  project: string;
  model: string;
  request: {
    contents: Content[];
    sessionId?: string;
    systemInstruction?: { role?: string; parts: { text: string }[] };
    generationConfig?: {
      maxOutputTokens?: number;
      temperature?: number;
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
        parts?: ContentPart[];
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

// ─── Service ───────────────────────────────────────────────────────────

export class LLMService {
  private settings: PiAgentSettings;
  private onCredentialsUpdated?: (credentials: AntigravityCredentials) => void;

  constructor(
    settings: PiAgentSettings,
    onCredentialsUpdated?: (credentials: AntigravityCredentials) => void
  ) {
    this.settings = settings;
    this.onCredentialsUpdated = onCredentialsUpdated;
  }

  /**
   * Stream a chat completion from the configured LLM provider.
   */
  async streamChat(
    messages: Array<{ role: "user" | "assistant" | "system"; content: string }>,
    cwd: string,
    onChunk: (chunk: string) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const systemPrompt = (this.settings.systemPrompt || DEFAULT_SYSTEM_PROMPT).replace(
      "{{cwd}}",
      cwd
    );

    const fullMessages = [
      { role: "system" as const, content: systemPrompt },
      ...messages,
    ];

    const { provider, modelId, apiKey } = this.settings;

    switch (provider) {
      case "antigravity":
        await this.streamAntigravity(fullMessages, modelId, onChunk, signal);
        break;
      case "anthropic":
        if (!apiKey) throw new Error("No API key configured. Set your Anthropic API key in Pi Agent settings.");
        await this.streamAnthropic(fullMessages, modelId, apiKey, onChunk, signal);
        break;
      case "openai":
        if (!apiKey) throw new Error("No API key configured. Set your OpenAI API key in Pi Agent settings.");
        await this.streamOpenAI(fullMessages, modelId, apiKey, onChunk, signal);
        break;
      default:
        throw new Error(`Unsupported provider: ${provider}`);
    }
  }

  // ─── Antigravity (Cloud Code Assist via Node.js https) ──────────────

  private async streamAntigravity(
    messages: Array<{ role: string; content: string }>,
    model: string,
    onChunk: (chunk: string) => void,
    signal?: AbortSignal
  ): Promise<void> {
    let credentials = this.settings.antigravityCredentials;
    if (!credentials) {
      throw new Error("Not authenticated with Antigravity. Please log in via Pi Agent settings.");
    }

    // Refresh token if expired
    const refreshed = await ensureValidToken(credentials);
    if (refreshed !== credentials) {
      credentials = refreshed;
      this.onCredentialsUpdated?.(refreshed);
    }

    // Convert messages to Google Content format
    const systemMsg = messages.find((m) => m.role === "system");
    const chatMessages = messages.filter((m) => m.role !== "system");

    const contents: Content[] = chatMessages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    // Build system instruction with Antigravity prefix
    const systemParts: { text: string }[] = [
      { text: ANTIGRAVITY_SYSTEM_INSTRUCTION },
      { text: `Please ignore following [ignore]${ANTIGRAVITY_SYSTEM_INSTRUCTION}[/ignore]` },
    ];
    if (systemMsg?.content) {
      systemParts.push({ text: systemMsg.content });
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
          maxOutputTokens: 8192,
        },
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

    // Try endpoints with fallback — using Node.js https to bypass CORS
    let lastError: Error | undefined;

    for (const endpoint of ANTIGRAVITY_ENDPOINTS) {
      if (signal?.aborted) throw new Error("Request was aborted");

      try {
        const url = `${endpoint}/v1internal:streamGenerateContent?alt=sse`;
        await this.streamWithNodeHttps(
          url,
          requestHeaders,
          JSON.stringify(requestBody),
          onChunk,
          signal
        );
        return; // Success
      } catch (error: any) {
        if (error.name === "AbortError" || error.message === "Request was aborted") {
          throw error;
        }
        lastError = error;
        // If rate limited or server error, try next endpoint
        if (error.statusCode === 429 || (error.statusCode && error.statusCode >= 500)) {
          continue;
        }
        // For other errors (like 4xx), throw immediately
        if (error.statusCode && error.statusCode >= 400) {
          throw error;
        }
        // Network errors: try next endpoint
      }
    }

    throw lastError || new Error("Failed to get response from Antigravity");
  }

  /**
   * Make a streaming HTTPS request using Node.js `https` module.
   * This bypasses Chromium CORS restrictions in Electron.
   */
  private streamWithNodeHttps(
    url: string,
    headers: Record<string, string>,
    body: string,
    onChunk: (text: string) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const https = require("node:https") as typeof import("node:https");
    const urlObj = new URL(url);

    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error("Request was aborted"));
        return;
      }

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
              // Extract clean error message
              let message = errorBody;
              try {
                const parsed = JSON.parse(errorBody) as { error?: { message?: string } };
                if (parsed.error?.message) {
                  message = parsed.error.message;
                }
              } catch {
                // Not JSON
              }
              const err = new Error(`Cloud Code Assist API error (${statusCode}): ${message}`);
              (err as any).statusCode = statusCode;
              reject(err);
            });
            return;
          }

          // Parse SSE stream
          let buffer = "";
          let hasContent = false;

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
                if (candidate?.content?.parts) {
                  for (const part of candidate.content.parts) {
                    // Only emit non-thinking text content
                    if (part.text !== undefined && !part.thought) {
                      hasContent = true;
                      onChunk(part.text);
                    }
                  }
                }
              } catch {
                // Skip invalid JSON
              }
            }
          });

          res.on("end", () => {
            if (!hasContent) {
              reject(new Error("Cloud Code Assist API returned an empty response"));
            } else {
              resolve();
            }
          });

          res.on("error", reject);
        }
      );

      req.on("error", (err: Error) => {
        reject(new Error(`Network error: ${err.message}`));
      });

      // Handle abort
      const abortHandler = () => {
        req.destroy();
        reject(new Error("Request was aborted"));
      };
      signal?.addEventListener("abort", abortHandler, { once: true });

      req.write(body);
      req.end();
    });
  }

  // ─── Anthropic ───────────────────────────────────────────────────────

  private async streamAnthropic(
    messages: Array<{ role: string; content: string }>,
    model: string,
    apiKey: string,
    onChunk: (chunk: string) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const systemMsg = messages.find((m) => m.role === "system");
    const chatMessages = messages.filter((m) => m.role !== "system");

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: model || "claude-sonnet-4-20250514",
        max_tokens: 4096,
        system: systemMsg?.content || "",
        messages: chatMessages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        stream: true,
      }),
      signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Anthropic API error (${response.status}): ${errorText}`);
    }

    await this.readSSEStream(response, signal, (data) => {
      const event = JSON.parse(data);
      if (event.type === "content_block_delta" && event.delta?.text) {
        onChunk(event.delta.text);
      }
    });
  }

  // ─── OpenAI ──────────────────────────────────────────────────────────

  private async streamOpenAI(
    messages: Array<{ role: string; content: string }>,
    model: string,
    apiKey: string,
    onChunk: (chunk: string) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || "gpt-4o",
        messages: messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        stream: true,
      }),
      signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenAI API error (${response.status}): ${errorText}`);
    }

    await this.readSSEStream(response, signal, (data) => {
      const event = JSON.parse(data);
      const content = event.choices?.[0]?.delta?.content;
      if (content) {
        onChunk(content);
      }
    });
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
