/**
 * CompactionService — conversation context compression.
 * Reference: pi-mono/packages/coding-agent/src/core/compaction/compaction.ts
 *
 * When conversation history exceeds token limits, older messages are
 * summarized into a compact checkpoint that preserves essential context.
 */

import type {
  AgentConversationMessage,
  AssistantMessage,
  LLMResponse,
  StreamCallbacks,
} from "./agentTypes";
import type { LLMService } from "./LLMService";

// ─── Token Estimation ─────────────────────────────────────────────────

/** Rough token estimate: ~4 chars per token */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Estimate total tokens in a conversation */
export function estimateConversationTokens(
  messages: AgentConversationMessage[]
): number {
  let total = 0;
  for (const msg of messages) {
    total += estimateTokens(msg.content || "");
    if (msg.role === "assistant") {
      const asst = msg as AssistantMessage;
      if (asst.toolCalls) {
        for (const tc of asst.toolCalls) {
          total += estimateTokens(JSON.stringify(tc.args));
        }
      }
    }
  }
  return total;
}

// ─── Context Window Detection ─────────────────────────────────────────

const CONTEXT_WINDOWS: Record<string, number> = {
  "gemini-2.5-pro": 1048576,
  "gemini-2.5-flash": 1048576,
  "gemini-2.0-flash": 1048576,
  "gemini-3-flash": 1048576,
  "gemini-3-pro": 1048576,
  "claude-sonnet-4": 200000,
  "claude-opus-4": 200000,
  "claude-sonnet-4-5": 200000,
  "claude-opus-4-5": 200000,
  "claude-3.5-sonnet": 200000,
  "claude-3-5-sonnet": 200000,
  "claude-3-5-haiku": 200000,
  "claude-haiku-4-5": 200000,
  "gpt-4o": 128000,
  "gpt-4-turbo": 128000,
  "gpt-4.1": 1048576,
  "gpt-4.1-mini": 1048576,
  "o3": 200000,
  "o3-mini": 200000,
  "gpt-oss": 128000,
};

export function getContextWindow(modelId: string): number {
  // Try exact match
  if (CONTEXT_WINDOWS[modelId]) return CONTEXT_WINDOWS[modelId];

  // Try prefix match
  for (const [prefix, window] of Object.entries(CONTEXT_WINDOWS)) {
    if (modelId.startsWith(prefix)) return window;
  }

  // Default
  return 128000;
}

// ─── Serialization ────────────────────────────────────────────────────

function serializeConversation(
  messages: AgentConversationMessage[]
): string {
  const lines: string[] = [];

  for (const msg of messages) {
    switch (msg.role) {
      case "user":
        lines.push(`[User]: ${msg.content}`);
        break;
      case "assistant": {
        const asst = msg as AssistantMessage;
        if (asst.content) {
          lines.push(`[Assistant]: ${asst.content}`);
        }
        if (asst.toolCalls) {
          for (const tc of asst.toolCalls) {
            const argsStr = Object.entries(tc.args)
              .map(([k, v]) => {
                const val =
                  typeof v === "string"
                    ? `"${v.slice(0, 200)}"`
                    : JSON.stringify(v).slice(0, 200);
                return `${k}=${val}`;
              })
              .join(", ");
            lines.push(`[Tool call]: ${tc.name}(${argsStr})`);
          }
        }
        break;
      }
      case "tool_result": {
        const result =
          msg.content.length > 500
            ? msg.content.slice(0, 500) + "..."
            : msg.content;
        lines.push(`[Tool result ${msg.toolName}]: ${result}`);
        break;
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

// ─── Summarization Prompts ──────────────────────────────────────────

const COMPACTION_SYSTEM_PROMPT =
  "You are a context summarization assistant. Your task is to read a conversation " +
  "between a user and an AI assistant, then produce a structured summary following " +
  "the exact format specified.\n\n" +
  "Do NOT continue the conversation. Do NOT respond to any questions in the " +
  "conversation. ONLY output the structured summary.";

const SUMMARIZATION_PROMPT = `Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this EXACT format:

## Goal
[What is the user trying to accomplish?]

## Progress
### Done
- [x] [Completed tasks/changes with file paths]

### In Progress
- [ ] [Current work]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [What should happen next]

## Critical Context
- [Any file paths, names, error messages, or references needed to continue]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;

const UPDATE_SUMMARIZATION_PROMPT = `You previously created this summary:

<previous-summary>
{previousSummary}
</previous-summary>

New messages have been added. Update the summary to incorporate the new information:
- Keep existing content that is still relevant
- Update the Progress section
- Add any new Key Decisions
- Update Next Steps
- Add any new Critical Context

Output ONLY the updated summary in the same format.`;

// ─── Compaction Logic ─────────────────────────────────────────────────

/** Reserve tokens for the response + some buffer */
const DEFAULT_RESERVE_TOKENS = 16384;
/** Keep this many estimated tokens of recent messages */
const DEFAULT_KEEP_RECENT_TOKENS = 20000;

export interface CompactionResult {
  /** The generated summary */
  summary: string;
  /** Messages to keep (recent ones) */
  keptMessages: AgentConversationMessage[];
  /** Tokens before compaction */
  tokensBefore: number;
  /** Tokens after compaction (estimated) */
  tokensAfter: number;
}

/**
 * Check whether compaction is needed.
 */
export function shouldCompact(
  messages: AgentConversationMessage[],
  modelId: string,
  reserveTokens: number = DEFAULT_RESERVE_TOKENS
): boolean {
  if (messages.length < 6) return false;

  const contextWindow = getContextWindow(modelId);
  const currentTokens = estimateConversationTokens(messages);
  const threshold = contextWindow - reserveTokens;

  // Compact at 80% of threshold to give room
  return currentTokens > threshold * 0.8;
}

/**
 * Find the cut point — index where we split old vs. recent messages.
 * Returns the index of the first message to KEEP.
 */
function findCutPoint(
  messages: AgentConversationMessage[],
  keepRecentTokens: number = DEFAULT_KEEP_RECENT_TOKENS
): number {
  let tokens = 0;

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    let msgTokens = estimateTokens(msg.content || "");
    if (msg.role === "assistant") {
      const asst = msg as AssistantMessage;
      if (asst.toolCalls) {
        for (const tc of asst.toolCalls) {
          msgTokens += estimateTokens(JSON.stringify(tc.args));
        }
      }
    }

    tokens += msgTokens;

    if (tokens > keepRecentTokens) {
      // Cut at a user message boundary (don't split mid-turn)
      let cutIdx = i + 1;
      while (cutIdx < messages.length && messages[cutIdx].role !== "user") {
        cutIdx++;
      }
      return cutIdx;
    }
  }

  return 0; // Keep all
}

/**
 * Compact a conversation by summarizing older messages using the LLM.
 */
export async function compactConversation(
  messages: AgentConversationMessage[],
  llmService: LLMService,
  modelId: string,
  previousSummary?: string,
  signal?: AbortSignal
): Promise<CompactionResult> {
  const tokensBefore = estimateConversationTokens(messages);

  const cutIdx = findCutPoint(messages);

  if (cutIdx <= 0) {
    return {
      summary: previousSummary || "",
      keptMessages: messages,
      tokensBefore,
      tokensAfter: tokensBefore,
    };
  }

  const messagesToSummarize = messages.slice(0, cutIdx);
  const keptMessages = messages.slice(cutIdx);

  // Serialize old messages
  const serialized = serializeConversation(messagesToSummarize);

  // Build summarization prompt
  let userPrompt: string;
  if (previousSummary) {
    userPrompt =
      `<conversation>\n${serialized}\n</conversation>\n\n` +
      UPDATE_SUMMARIZATION_PROMPT.replace("{previousSummary}", previousSummary);
  } else {
    userPrompt = `<conversation>\n${serialized}\n</conversation>\n\n${SUMMARIZATION_PROMPT}`;
  }

  // Call LLM to generate summary
  const summaryMessages: AgentConversationMessage[] = [
    { role: "user", content: userPrompt },
  ];

  let summary = "";
  const response = await llmService.streamWithTools(
    summaryMessages,
    [], // no tools
    "", // cwd
    {
      onText: (chunk) => {
        summary += chunk;
      },
      onToolCall: () => {},
    },
    signal,
    undefined, // no additional system prompt
    COMPACTION_SYSTEM_PROMPT // override system prompt
  );

  summary = response.text || summary;

  const tokensAfter =
    estimateTokens(summary) + estimateConversationTokens(keptMessages);

  return {
    summary,
    keptMessages,
    tokensBefore,
    tokensAfter,
  };
}
