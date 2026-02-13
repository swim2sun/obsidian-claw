/**
 * Agent conversation types — unified message format for the agent loop.
 *
 * These types abstract over provider-specific message formats (Anthropic, OpenAI, Gemini).
 * The LLMService handles conversion to/from provider formats.
 *
 * Design note: thoughtSignature handling follows pi-mono/packages/ai/src/providers/google-shared.ts
 * — signatures must be preserved per-part and replayed exactly as received.
 */

// ─── Tool Call (from LLM) ─────────────────────────────────────────────────

/** A tool call made by the assistant in its response */
export interface AgentToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /**
   * Gemini 3: opaque encrypted signature of the model's internal thought process.
   * Must be replayed when sending this function call back in conversation history.
   * See: https://ai.google.dev/gemini-api/docs/thought-signatures
   */
  thoughtSignature?: string;
}

// ─── Conversation Messages ────────────────────────────────────────────────

/** Image data attached to a user message */
export interface MessageImage {
  data: string; // base64 encoded
  mimeType: string;
}

/** User message */
export interface UserMessage {
  role: "user";
  content: string;
  images?: MessageImage[];
}

/**
 * Assistant message (may contain text and/or tool calls).
 *
 * We store the provider/model that generated this message so we can determine
 * whether thoughtSignatures are valid when replaying (they're model-specific).
 * See: pi-mono/packages/ai/src/providers/transform-messages.ts
 */
export interface AssistantMessage {
  role: "assistant";
  content: string;
  toolCalls?: AgentToolCall[];
  /** Which provider generated this message (for signature validation on replay) */
  sourceProvider?: string;
  /** Which model generated this message (for signature validation on replay) */
  sourceModel?: string;
  /**
   * Gemini: thoughtSignature for the text content block.
   * The Gemini API may attach a signature to the last text part — we capture
   * and replay it to preserve reasoning context across turns.
   */
  textSignature?: string;
}

/** Tool result message (fed back after tool execution) */
export interface ToolResultMessage {
  role: "tool_result";
  toolCallId: string;
  toolName: string;
  content: string;
  isError?: boolean;
}

/** Union of all message types in the agent conversation */
export type AgentConversationMessage = UserMessage | AssistantMessage | ToolResultMessage;

// ─── LLM Response ─────────────────────────────────────────────────────────

/** Structured response from a single LLM call */
export interface LLMResponse {
  /** Accumulated text content */
  text: string;
  /** Tool calls requested by the LLM */
  toolCalls: AgentToolCall[];
  /** Why the LLM stopped generating */
  finishReason: "stop" | "tool_use" | "max_tokens" | "error";
  /** Gemini: thoughtSignature for the text content (captured from the last text part) */
  textSignature?: string;
}

// ─── Stream Callbacks ─────────────────────────────────────────────────────

/** Callbacks for streaming LLM responses */
export interface StreamCallbacks {
  /** Called for each text chunk */
  onText: (chunk: string) => void;
  /** Called when a complete tool call is parsed */
  onToolCall: (toolCall: AgentToolCall) => void;
}

// ─── Agent Events (emitted by AgentService) ───────────────────────────────

export type AgentEvent =
  | { type: "agent_start" }
  | { type: "text_chunk"; text: string }
  | { type: "text_done"; fullText: string }
  | { type: "tool_call_start"; toolCall: AgentToolCall }
  | { type: "tool_call_end"; toolCallId: string; result: string; isError: boolean }
  | { type: "tool_output_update"; toolCallId: string; partialOutput: string }
  | { type: "turn_complete"; turnIndex: number }
  | { type: "agent_done"; finalText: string }
  | { type: "agent_error"; error: string }
  | { type: "compaction_start"; tokensBefore: number }
  | { type: "compaction_done"; tokensBefore: number; tokensAfter: number };

// ─── Agent Event Listener ─────────────────────────────────────────────────

export type AgentEventListener = (event: AgentEvent) => void;
