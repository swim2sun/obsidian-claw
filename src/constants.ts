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

/** Provider metadata for display and configuration */
export interface ProviderInfo {
  /** Display name shown in the provider dropdown */
  label: string;
  /** Short description */
  desc: string;
  /** Whether this provider requires an API key */
  needsApiKey: boolean;
  /** Whether this provider uses a custom base URL */
  needsBaseUrl: boolean;
  /** Default base URL (if any) — pre-filled for convenience */
  defaultBaseUrl?: string;
  /** API key placeholder hint */
  apiKeyPlaceholder?: string;
}

export const PROVIDERS: Record<string, ProviderInfo> = {
  antigravity: {
    label: "Antigravity (Free — Gemini, Claude, GPT)",
    desc: "Google Cloud Code Assist (free, OAuth)",
    needsApiKey: false,
    needsBaseUrl: false,
  },
  anthropic: {
    label: "Anthropic (Claude)",
    desc: "Direct Anthropic API",
    needsApiKey: true,
    needsBaseUrl: false,
    apiKeyPlaceholder: "sk-ant-...",
  },
  openai: {
    label: "OpenAI (GPT)",
    desc: "Direct OpenAI API",
    needsApiKey: true,
    needsBaseUrl: false,
    apiKeyPlaceholder: "sk-...",
  },
  google: {
    label: "Google Gemini (Direct API)",
    desc: "Google Generative AI API (Gemini models)",
    needsApiKey: true,
    needsBaseUrl: false,
    apiKeyPlaceholder: "AIza...",
  },
  openrouter: {
    label: "OpenRouter",
    desc: "Access 200+ models with one API key",
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    apiKeyPlaceholder: "sk-or-...",
  },
  groq: {
    label: "Groq",
    desc: "Ultra-fast inference (Llama, Mixtral, Gemma)",
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    apiKeyPlaceholder: "gsk_...",
  },
  deepseek: {
    label: "DeepSeek",
    desc: "DeepSeek models (DeepSeek-V3, DeepSeek-R1)",
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: "https://api.deepseek.com",
    apiKeyPlaceholder: "sk-...",
  },
  xai: {
    label: "xAI (Grok)",
    desc: "xAI's Grok models",
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: "https://api.x.ai/v1",
    apiKeyPlaceholder: "xai-...",
  },
  mistral: {
    label: "Mistral AI",
    desc: "Mistral & Codestral models",
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: "https://api.mistral.ai/v1",
    apiKeyPlaceholder: "...",
  },
  "openai-compatible": {
    label: "OpenAI-Compatible (Custom)",
    desc: "Any OpenAI-compatible API (Ollama, vLLM, LM Studio, etc.)",
    needsApiKey: false, // optional for local models
    needsBaseUrl: true,
    defaultBaseUrl: "http://localhost:11434/v1",
    apiKeyPlaceholder: "Optional API key...",
  },
};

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
  google: [
    { id: "gemini-2.5-pro-preview-06-05", name: "Gemini 2.5 Pro" },
    { id: "gemini-2.5-flash-preview-05-20", name: "Gemini 2.5 Flash" },
    { id: "gemini-2.0-flash", name: "Gemini 2.0 Flash" },
    { id: "gemini-2.0-flash-lite", name: "Gemini 2.0 Flash Lite" },
  ],
  openrouter: [
    { id: "anthropic/claude-sonnet-4-20250514", name: "Claude Sonnet 4" },
    { id: "anthropic/claude-opus-4-20250514", name: "Claude Opus 4" },
    { id: "anthropic/claude-sonnet-4-5-20250929", name: "Claude Sonnet 4.5" },
    { id: "openai/gpt-4o", name: "GPT-4o" },
    { id: "openai/gpt-4.1", name: "GPT-4.1" },
    { id: "openai/o3", name: "o3" },
    { id: "google/gemini-2.5-pro-preview", name: "Gemini 2.5 Pro" },
    { id: "google/gemini-2.5-flash-preview", name: "Gemini 2.5 Flash" },
    { id: "deepseek/deepseek-r1", name: "DeepSeek R1" },
    { id: "deepseek/deepseek-chat", name: "DeepSeek V3" },
    { id: "meta-llama/llama-4-maverick", name: "Llama 4 Maverick" },
    { id: "meta-llama/llama-4-scout", name: "Llama 4 Scout" },
    { id: "qwen/qwen3-235b-a22b", name: "Qwen3 235B" },
  ],
  groq: [
    { id: "llama-3.3-70b-versatile", name: "Llama 3.3 70B" },
    { id: "llama-3.1-8b-instant", name: "Llama 3.1 8B" },
    { id: "llama3-70b-8192", name: "Llama 3 70B" },
    { id: "mixtral-8x7b-32768", name: "Mixtral 8x7B" },
    { id: "gemma2-9b-it", name: "Gemma 2 9B" },
    { id: "qwen-qwq-32b", name: "QwQ 32B" },
  ],
  deepseek: [
    { id: "deepseek-chat", name: "DeepSeek V3" },
    { id: "deepseek-reasoner", name: "DeepSeek R1" },
  ],
  xai: [
    { id: "grok-3", name: "Grok 3" },
    { id: "grok-3-mini", name: "Grok 3 Mini" },
    { id: "grok-2", name: "Grok 2" },
  ],
  mistral: [
    { id: "mistral-large-latest", name: "Mistral Large" },
    { id: "mistral-medium-latest", name: "Mistral Medium" },
    { id: "mistral-small-latest", name: "Mistral Small" },
    { id: "codestral-latest", name: "Codestral" },
    { id: "devstral-small-latest", name: "Devstral Small" },
  ],
  "openai-compatible": [],
};

export const DEFAULT_MODELS: Record<string, string> = {
  antigravity: "gemini-2.5-pro",
  anthropic: "claude-sonnet-4-20250514",
  openai: "gpt-4o",
  google: "gemini-2.5-pro-preview-06-05",
  openrouter: "anthropic/claude-sonnet-4-20250514",
  groq: "llama-3.3-70b-versatile",
  deepseek: "deepseek-chat",
  xai: "grok-3",
  mistral: "mistral-large-latest",
  "openai-compatible": "",
};

/**
 * Providers that use the OpenAI-compatible chat completions API format.
 * These all share the same streaming/parsing logic, differing only in baseUrl and headers.
 */
export const OPENAI_COMPATIBLE_PROVIDERS = new Set([
  "openai",
  "openrouter",
  "groq",
  "deepseek",
  "xai",
  "mistral",
  "openai-compatible",
]);
