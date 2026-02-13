/**
 * Tool system types — inspired by pi-agent-core's AgentTool interface (design reference only).
 *
 * Each tool has:
 * - A JSON Schema for parameters (used in function calling)
 * - An execute function that returns a result
 * - Metadata (name, description, label)
 */

// ─── JSON Schema types (simplified, matches OpenAI/Anthropic function calling) ──

export interface JsonSchema {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface JsonSchemaProperty {
  type: "string" | "number" | "boolean" | "integer";
  description?: string;
  enum?: string[];
}

// ─── Tool definition ────────────────────────────────────────────────────────

export interface ToolDefinition {
  /** Unique tool name (e.g. "read", "bash") */
  name: string;
  /** Human-readable label for UI */
  label: string;
  /** Description sent to LLM */
  description: string;
  /** JSON Schema for parameters */
  parameters: JsonSchema;
  /** Execute the tool and return a result */
  execute: (
    params: Record<string, unknown>,
    signal?: AbortSignal,
    onUpdate?: ToolUpdateCallback,
  ) => Promise<ToolResult>;
}

// ─── Tool result ────────────────────────────────────────────────────────────

export interface ToolResult {
  /** Text content returned to the LLM */
  content: string;
  /** Whether execution resulted in an error */
  isError?: boolean;
  /** Optional structured details for UI rendering */
  details?: ToolResultDetails;
}

export type ToolResultDetails =
  | { type: "bash"; exitCode: number | null; output: string }
  | { type: "read"; path: string; lineCount: number }
  | { type: "write"; path: string; bytesWritten: number }
  | { type: "edit"; path: string; diff: string; rejected?: boolean };

// ─── Tool update callback (for streaming bash output) ───────────────────────

export type ToolUpdateCallback = (partialResult: { content: string }) => void;

// ─── Tool call from LLM ────────────────────────────────────────────────────

export interface ToolCall {
  /** Tool call ID (from the LLM response) */
  id: string;
  /** Tool name */
  name: string;
  /** Parsed arguments */
  args: Record<string, unknown>;
}

// ─── Tool call info for UI ──────────────────────────────────────────────────

export interface ToolCallStatus {
  /** Tool call ID */
  id: string;
  /** Tool name */
  name: string;
  /** Display name for UI */
  label: string;
  /** Parsed arguments */
  args: Record<string, unknown>;
  /** Current state */
  state: "pending" | "running" | "completed" | "error";
  /** Result (when completed) */
  result?: ToolResult;
  /** Error message (when error) */
  error?: string;
  /** Partial output (for streaming tools like bash) */
  partialOutput?: string;
}
