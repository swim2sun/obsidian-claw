export interface MessageImage {
  data: string; // base64 encoded
  mimeType: string;
}

export interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  content: string;
  timestamp: number;
  isStreaming?: boolean;
  toolCalls?: ToolCallInfo[];
  isErrorMessage?: boolean;
  images?: MessageImage[];
}

export interface ToolCallInfo {
  id: string;
  toolName: string;
  displayName: string;
  args: Record<string, unknown>;
  result?: string;
  isExecuting: boolean;
  error?: string;
}

export interface AntigravityCredentials {
  refreshToken: string;
  accessToken: string;
  expiresAt: number; // timestamp in ms
  projectId: string;
  email?: string;
}

/**
 * Bash confirmation mode:
 * - "off"    — never confirm, execute immediately
 * - "smart"  — only confirm potentially dangerous commands, auto-approve safe ones
 * - "always" — confirm every bash command before execution
 */
export type BashConfirmMode = "off" | "smart" | "always";

export interface ClawSettings {
  // LLM Provider settings
  provider: string;
  modelId: string;
  apiKey: string;
  /** Custom API base URL (used by openai-compatible, openrouter, groq, etc.) */
  baseUrl: string;

  // Antigravity OAuth credentials (stored persistently)
  antigravityCredentials: AntigravityCredentials | null;

  // Agent settings
  systemPrompt: string;
  enableBash: boolean;
  bashConfirmation: BashConfirmMode;
  bashTimeout: number;
  bashBlacklist: string[];

  // Tool settings
  enabledTools: string[];

  // Skills settings
  disabledSkills: string[];

  // Context settings
  autoIncludeActiveNote: boolean;

  // Edit confirmation
  autoAcceptEdits: boolean;

  // UI settings
  showToolResults: boolean;

  // Trigger/Automation settings
  /** Whether to run triggers on this device (local-only, not synced) */
  enableTriggersOnThisDevice: boolean;
}

export const DEFAULT_SETTINGS: ClawSettings = {
  provider: "antigravity",
  modelId: "gemini-2.5-pro",
  apiKey: "",
  baseUrl: "",
  antigravityCredentials: null,
  systemPrompt: "",
  enableBash: true,
  bashConfirmation: "smart",
  bashTimeout: 30000,
  bashBlacklist: ["rm -rf /", "sudo rm", "mkfs", "dd if=", "> /dev/"],
  enabledTools: ["read", "bash", "edit", "write", "vault"],
  disabledSkills: [],
  autoIncludeActiveNote: true,
  autoAcceptEdits: false,
  showToolResults: true,
  enableTriggersOnThisDevice: false, // Default off — user must opt-in
};
