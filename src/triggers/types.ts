/**
 * Trigger system types — defines events, actions, and conditions for automated workflows.
 *
 * Ref: PLAN.md Phase 8
 */

// ─── Trigger Event Types ─────────────────────────────────────────────────────

export type TriggerEvent =
  | { type: "on-vault-open" }
  | { type: "on-daily-note-create" }
  | { type: "on-file-create"; pattern?: string }
  | { type: "on-file-modify"; pattern?: string }
  | { type: "on-interval"; minutes: number }
  | { type: "on-cron"; expression: string };

export type TriggerEventType = TriggerEvent["type"];

// ─── Trigger Action Types ────────────────────────────────────────────────────

export type TriggerAction =
  | { type: "run-skill"; skillName: string; variables?: Record<string, string> }
  | { type: "run-prompt"; prompt: string };

// ─── Trigger Condition Types ─────────────────────────────────────────────────

export interface TriggerCondition {
  type: "weekday" | "tag-exists" | "file-matches";
  value: string;
}

// ─── Trigger Definition ──────────────────────────────────────────────────────

export interface Trigger {
  /** Unique identifier */
  id: string;
  /** User-readable name */
  name: string;
  /** Whether the trigger is active */
  enabled: boolean;
  /** Event that activates this trigger */
  event: TriggerEvent;
  /** What to execute when triggered */
  action: TriggerAction;
  /** Optional conditions to filter events */
  conditions?: TriggerCondition[];
  /** Last execution timestamp (ms) */
  lastRun?: number;
  /** Total execution count */
  runCount: number;
  /** Creation timestamp (ms) */
  createdAt: number;
}

// ─── Trigger Execution Context ───────────────────────────────────────────────

export interface TriggerContext {
  /** The trigger being executed */
  trigger: Trigger;
  /** Timestamp when the trigger fired */
  firedAt: number;
  /** File path that caused the trigger (for file events) */
  filePath?: string;
  /** Additional metadata */
  metadata?: Record<string, string>;
}

// ─── Trigger Run Status ──────────────────────────────────────────────────────

export type TriggerRunStatus = "running" | "success" | "error" | "cancelled" | "timeout";

// ─── Safety Limits ───────────────────────────────────────────────────────────

export interface TriggerSafetyLimits {
  /** Maximum tokens per single trigger execution (default: 10000) */
  maxTokensPerRun: number;
  /** Maximum daily trigger executions across all triggers (default: 50) */
  maxDailyRuns: number;
  /** Whether triggers can use bash tool (default: false) */
  allowBash: boolean;
  /** Timeout per execution in ms (default: 120_000 = 2 min) */
  executionTimeoutMs: number;
}

export const DEFAULT_SAFETY_LIMITS: TriggerSafetyLimits = {
  maxTokensPerRun: 10_000,
  maxDailyRuns: 50,
  allowBash: false,
  executionTimeoutMs: 120_000,
};

// ─── Event Labels (for UI) ───────────────────────────────────────────────────

export const EVENT_TYPE_LABELS: Record<TriggerEventType, string> = {
  "on-vault-open": "Vault 打开时",
  "on-daily-note-create": "创建 Daily Note 时",
  "on-file-create": "创建新文件时",
  "on-file-modify": "文件修改后",
  "on-interval": "固定间隔",
  "on-cron": "Cron 定时",
};
