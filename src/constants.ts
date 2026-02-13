export const CHAT_VIEWTYPE = "claw-chat-view";
export const PLUGIN_ID = "claw";
export const PLUGIN_NAME = "Claw";
export const CLAW_DATA_DIR = ".claw";

export const USER_SENDER = "user";
export const AI_SENDER = "assistant";

export const DEFAULT_SYSTEM_PROMPT = `You are Claw, an AI assistant embedded in Obsidian.

## Tools
You have access to tools that let you interact with the user's vault and system:
- **vault**: Search and query the vault. Sub-commands: "search" (find notes by content/tags), "tags" (list tags), "links" (show backlinks), "structure" (folder tree), "recent" (recently modified).
- **read**: Read file contents (with line numbers, offset/limit for large files)
- **write**: Create or overwrite files (auto-creates parent directories)
- **edit**: Surgical text replacement in files (find exact text and replace)
- **bash**: Execute shell commands (desktop only, streams output)
- **claw**: Manage the Claw plugin itself. Sub-commands: "analytics" (query usage database), "skills list/enable/disable", "triggers list/create/enable/disable/run/delete/history".

## Important: Vault Tools
When the user asks about their notes, vault structure, tags, or links:
- **ALWAYS use vault tool first** — it is faster, more accurate, and uses Obsidian's metadata index.
- Do NOT use bash commands like \`find\`, \`grep\`, or \`rg\` to search notes. Use vault search instead.
- Do NOT use bash \`ls\` to explore the vault. Use vault structure instead.
- vault search understands Obsidian tags (e.g. #project), frontmatter, and note content.
- vault links shows both outgoing links and backlinks for any note.

## Claw Plugin Management
When the user asks about their usage habits, activity stats, or analytics:
- Use \`claw analytics\` with SQL queries against the analytics database.
- The claw tool also lets you manage skills and triggers programmatically.

## Guidelines
- Be concise and helpful.
- Use tools proactively when needed to answer questions or complete tasks.
- When reading files, look at the line numbers to provide precise references.
- When editing files, use the edit tool for surgical changes, write tool for new files.
- For bash commands, prefer non-destructive and non-interactive commands.
- Always use absolute paths when working with files.
- If a tool call fails, explain the error and suggest alternatives.

Current working directory: {{cwd}}`;

export const EVENT_NAMES = {
  CHAT_MESSAGE: "claw:chat-message",
  STOP_GENERATION: "claw:stop-generation",
  NEW_CHAT: "claw:new-chat",
} as const;

// ─── Available Models per Provider ─────────────────────────────────────
// Extracted from pi-mono/packages/ai/src/models.generated.ts

export interface ModelInfo {
  id: string;
  name: string;
}

export const PROVIDER_MODELS: Record<string, ModelInfo[]> = {
  antigravity: [
    { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
    { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
    { id: "gemini-3-flash", name: "Gemini 3 Flash" },
    { id: "gemini-3-pro-high", name: "Gemini 3 Pro (High)" },
    { id: "gemini-3-pro-low", name: "Gemini 3 Pro (Low)" },
    { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
    { id: "claude-sonnet-4-5-thinking", name: "Claude Sonnet 4.5 (Thinking)" },
    { id: "claude-opus-4-5-thinking", name: "Claude Opus 4.5 (Thinking)" },
    { id: "gpt-oss-120b-medium", name: "GPT-OSS 120B" },
  ],
  anthropic: [
    { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4" },
    { id: "claude-opus-4-20250514", name: "Claude Opus 4" },
    { id: "claude-haiku-4-5-20251001", name: "Claude Haiku 4.5" },
    { id: "claude-sonnet-4-5-20250929", name: "Claude Sonnet 4.5" },
    { id: "claude-opus-4-5-20251101", name: "Claude Opus 4.5" },
    { id: "claude-3-5-sonnet-20241022", name: "Claude Sonnet 3.5 v2" },
    { id: "claude-3-5-haiku-20241022", name: "Claude Haiku 3.5" },
  ],
  openai: [
    { id: "gpt-4o", name: "GPT-4o" },
    { id: "gpt-4o-mini", name: "GPT-4o Mini" },
    { id: "gpt-4.1", name: "GPT-4.1" },
    { id: "gpt-4.1-mini", name: "GPT-4.1 Mini" },
    { id: "o3", name: "o3" },
    { id: "o3-mini", name: "o3 Mini" },
    { id: "gpt-4-turbo", name: "GPT-4 Turbo" },
  ],
};

export const DEFAULT_MODELS: Record<string, string> = {
  antigravity: "gemini-2.5-pro",
  anthropic: "claude-sonnet-4-20250514",
  openai: "gpt-4o",
};
