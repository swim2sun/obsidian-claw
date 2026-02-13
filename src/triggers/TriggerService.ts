/**
 * TriggerService — manages trigger lifecycle, event subscriptions, and execution.
 *
 * Responsibilities:
 * - Subscribe to Obsidian events (file-open, file-create, file-modify, etc.)
 * - Manage interval/cron timers
 * - Execute triggers by creating isolated agent sessions
 * - Log execution results to SQLite
 * - Enforce safety limits
 *
 * Ref: PLAN.md Phase 8, pi-mono trigger patterns
 */

import { type App, type EventRef, Modal, Notice, TFile } from "obsidian";
import type { Trigger, TriggerContext, TriggerSafetyLimits, TriggerRunStatus } from "./types";
import { DEFAULT_SAFETY_LIMITS } from "./types";
import { TriggerStore } from "./TriggerStore";
import type { DatabaseService } from "@/services/DatabaseService";
import type { ClawSettings, AntigravityCredentials } from "@/types";
import { AgentService } from "@/services/AgentService";
import type { AgentEventListener } from "@/services/agentTypes";
import type { Skill } from "@/skills/types";

// ─── Cron parsing ────────────────────────────────────────────────────────────

import { CronExpressionParser } from "cron-parser";

// ─── Constants ───────────────────────────────────────────────────────────────

/** Debounce delay for file-modify events (ms) */
const FILE_MODIFY_DEBOUNCE_MS = 5_000;

/** Check interval for cron triggers (ms) */
const CRON_CHECK_INTERVAL_MS = 60_000; // Check every minute

/** Daily run count reset key in events table */
const DAILY_RUN_COUNT_EVENT_TYPE = "trigger-daily-count";

export class TriggerService {
  private app: App;
  private store: TriggerStore;
  private db: DatabaseService | null;
  private settings: ClawSettings;
  private skills: Skill[];
  private safetyLimits: TriggerSafetyLimits;
  private onCredentialsUpdated?: (credentials: AntigravityCredentials) => void;

  // Active subscriptions and timers
  private eventRefs: EventRef[] = [];
  private intervalTimers: Map<string, ReturnType<typeof setInterval>> = new Map();
  private cronCheckTimer: ReturnType<typeof setInterval> | null = null;
  private fileModifyDebounce: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private runningTriggers: Map<string, AbortController> = new Map();

  // Daily execution counter
  private dailyRunCount = 0;
  private dailyResetDate = "";

  constructor(
    app: App,
    settings: ClawSettings,
    db: DatabaseService | null,
    skills: Skill[],
    safetyLimits?: Partial<TriggerSafetyLimits>,
    onCredentialsUpdated?: (credentials: AntigravityCredentials) => void
  ) {
    this.app = app;
    this.settings = settings;
    this.db = db;
    this.skills = skills;
    this.safetyLimits = { ...DEFAULT_SAFETY_LIMITS, ...safetyLimits };
    this.onCredentialsUpdated = onCredentialsUpdated;
    this.store = new TriggerStore(app);
  }

  // ─── Lifecycle ───────────────────────────────────────────────────────

  /**
   * Initialize the trigger service: load triggers, subscribe to events, start timers.
   * Only starts execution if `enableTriggersOnThisDevice` is true.
   */
  async start(): Promise<void> {
    await this.store.load();
    const triggers = this.store.getAll();

    console.log(`[TriggerService] Loaded ${triggers.length} trigger(s)`);

    // Check if triggers should run on this device
    if (!this.settings.enableTriggersOnThisDevice) {
      console.log("[TriggerService] Trigger execution disabled on this device. Enable in Settings → Triggers.");
      return;
    }

    // Reset daily counter if needed
    this.resetDailyCountIfNeeded();

    // Subscribe to Obsidian events
    this.subscribeEvents();

    // Start interval timers for enabled triggers
    for (const trigger of triggers) {
      if (trigger.enabled) {
        this.startTriggerTimer(trigger);
      }
    }

    // Start cron check timer
    this.startCronChecker();

    // Check for missed runs
    await this.checkMissedRuns();

    // Fire on-vault-open triggers
    await this.fireEventTriggers("on-vault-open");
  }

  /**
   * Stop all event subscriptions and timers.
   */
  stop(): void {
    // Unsubscribe Obsidian events
    for (const ref of this.eventRefs) {
      this.app.workspace.offref(ref);
    }
    this.eventRefs = [];

    // Clear interval timers
    for (const timer of this.intervalTimers.values()) {
      clearInterval(timer);
    }
    this.intervalTimers.clear();

    // Clear cron checker
    if (this.cronCheckTimer) {
      clearInterval(this.cronCheckTimer);
      this.cronCheckTimer = null;
    }

    // Clear debounce timers
    for (const timer of this.fileModifyDebounce.values()) {
      clearTimeout(timer);
    }
    this.fileModifyDebounce.clear();

    // Cancel running triggers
    for (const [id, controller] of this.runningTriggers.entries()) {
      controller.abort();
      console.log(`[TriggerService] Cancelled running trigger: ${id}`);
    }
    this.runningTriggers.clear();

    console.log("[TriggerService] Stopped");
  }

  // ─── Public API ──────────────────────────────────────────────────────

  getStore(): TriggerStore {
    return this.store;
  }

  /**
   * Create and register a new trigger.
   */
  async createTrigger(trigger: Omit<Trigger, "id" | "runCount" | "createdAt">): Promise<Trigger> {
    const newTrigger: Trigger = {
      ...trigger,
      id: this.store.generateId(),
      runCount: 0,
      createdAt: Date.now(),
    };
    await this.store.add(newTrigger);

    if (newTrigger.enabled) {
      this.startTriggerTimer(newTrigger);
    }

    console.log(`[TriggerService] Created trigger: ${newTrigger.name} (${newTrigger.id})`);
    return newTrigger;
  }

  /**
   * Update a trigger's settings.
   */
  async updateTrigger(id: string, updates: Partial<Trigger>): Promise<void> {
    const existing = this.store.get(id);
    if (!existing) return;

    // Stop old timer if event config changed
    if (updates.event || updates.enabled === false) {
      this.stopTriggerTimer(id);
    }

    await this.store.update(id, updates);

    // Restart timer if enabled
    const updated = this.store.get(id);
    if (updated?.enabled) {
      this.startTriggerTimer(updated);
    }
  }

  /**
   * Delete a trigger.
   */
  async deleteTrigger(id: string): Promise<void> {
    this.stopTriggerTimer(id);
    await this.store.remove(id);
    console.log(`[TriggerService] Deleted trigger: ${id}`);
  }

  /**
   * Manually run a trigger (for testing/debugging).
   */
  async runTriggerNow(id: string): Promise<void> {
    const trigger = this.store.get(id);
    if (!trigger) {
      new Notice(`Trigger not found: ${id}`);
      return;
    }

    const context: TriggerContext = {
      trigger,
      firedAt: Date.now(),
      metadata: { manualRun: "true" },
    };

    await this.executeTrigger(context);
  }

  // ─── Event Subscriptions ─────────────────────────────────────────────

  private subscribeEvents(): void {
    // on-file-create
    const createRef = this.app.vault.on("create", (file) => {
      if (file instanceof TFile && file.extension === "md") {
        // Check if it's a daily note
        const isDailyNote = this.isDailyNote(file);
        if (isDailyNote) {
          this.fireEventTriggers("on-daily-note-create", file.path);
        }
        this.fireEventTriggers("on-file-create", file.path);
      }
    });
    this.eventRefs.push(createRef);

    // on-file-modify (debounced)
    const modifyRef = this.app.vault.on("modify", (file) => {
      if (file instanceof TFile && file.extension === "md") {
        this.handleFileModify(file.path);
      }
    });
    this.eventRefs.push(modifyRef);
  }

  private handleFileModify(filePath: string): void {
    // Clear existing debounce for this file
    const existing = this.fileModifyDebounce.get(filePath);
    if (existing) clearTimeout(existing);

    // Set new debounce
    const timer = setTimeout(() => {
      this.fileModifyDebounce.delete(filePath);
      this.fireEventTriggers("on-file-modify", filePath);
    }, FILE_MODIFY_DEBOUNCE_MS);

    this.fileModifyDebounce.set(filePath, timer);
  }

  /**
   * Basic heuristic to detect daily notes.
   * Checks if filename matches common daily note patterns (YYYY-MM-DD).
   */
  private isDailyNote(file: TFile): boolean {
    const datePattern = /^\d{4}-\d{2}-\d{2}/;
    return datePattern.test(file.basename);
  }

  // ─── Timer Management ────────────────────────────────────────────────

  private startTriggerTimer(trigger: Trigger): void {
    if (trigger.event.type === "on-interval") {
      // Clear existing timer
      this.stopTriggerTimer(trigger.id);

      const intervalMs = trigger.event.minutes * 60 * 1000;
      const timer = setInterval(() => {
        this.fireEventTriggers("on-interval", undefined, trigger.id);
      }, intervalMs);

      this.intervalTimers.set(trigger.id, timer);
      console.log(`[TriggerService] Started interval timer for ${trigger.name}: every ${trigger.event.minutes}min`);
    }
    // Cron triggers are handled by the central cron checker
  }

  private stopTriggerTimer(triggerId: string): void {
    const timer = this.intervalTimers.get(triggerId);
    if (timer) {
      clearInterval(timer);
      this.intervalTimers.delete(triggerId);
    }
  }

  private startCronChecker(): void {
    // Check every minute if any cron triggers should fire
    this.cronCheckTimer = setInterval(() => {
      this.checkCronTriggers();
    }, CRON_CHECK_INTERVAL_MS);
  }

  private checkCronTriggers(): void {
    const now = new Date();
    const triggers = this.store.getAll();

    for (const trigger of triggers) {
      if (!trigger.enabled || trigger.event.type !== "on-cron") continue;

      try {
        const cron = CronExpressionParser.parse(trigger.event.expression);
        const prev = cron.prev();

        // If the previous match is within the last minute, fire it
        const prevTime = prev.getTime();
        const diffMs = now.getTime() - prevTime;

        if (diffMs >= 0 && diffMs < CRON_CHECK_INTERVAL_MS) {
          // Avoid double-firing: check if lastRun is close to prevTime
          if (!trigger.lastRun || (prevTime - trigger.lastRun) > CRON_CHECK_INTERVAL_MS) {
            this.fireEventTriggers("on-cron", undefined, trigger.id);
          }
        }
      } catch (err) {
        console.error(`[TriggerService] Invalid cron expression for trigger ${trigger.name}:`, err);
      }
    }
  }

  // ─── Trigger Firing ──────────────────────────────────────────────────

  /**
   * Find and execute all enabled triggers matching the given event type.
   */
  private async fireEventTriggers(
    eventType: string,
    filePath?: string,
    specificTriggerId?: string
  ): Promise<void> {
    const triggers = this.store.getAll();

    for (const trigger of triggers) {
      if (!trigger.enabled) continue;
      if (specificTriggerId && trigger.id !== specificTriggerId) continue;
      if (trigger.event.type !== eventType && !specificTriggerId) continue;

      // Check pattern matching for file events
      if (filePath && (trigger.event.type === "on-file-create" || trigger.event.type === "on-file-modify")) {
        const pattern = trigger.event.pattern;
        if (pattern && !this.matchesPattern(filePath, pattern)) {
          continue;
        }
      }

      // Check conditions
      if (!this.checkConditions(trigger, filePath)) {
        continue;
      }

      const context: TriggerContext = {
        trigger,
        firedAt: Date.now(),
        filePath,
      };

      // Execute asynchronously (don't block event handling)
      this.executeTrigger(context).catch((err) => {
        console.error(`[TriggerService] Failed to execute trigger ${trigger.name}:`, err);
      });
    }
  }

  /**
   * Simple glob-like pattern matching.
   */
  private matchesPattern(filePath: string, pattern: string): boolean {
    // Simple wildcard matching: * matches any chars, ** matches path segments
    const regexStr = pattern
      .replace(/\*\*/g, "@@DOUBLE@@")
      .replace(/\*/g, "[^/]*")
      .replace(/@@DOUBLE@@/g, ".*");
    const regex = new RegExp(`^${regexStr}$`);
    return regex.test(filePath);
  }

  /**
   * Check trigger conditions.
   */
  private checkConditions(trigger: Trigger, filePath?: string): boolean {
    if (!trigger.conditions || trigger.conditions.length === 0) return true;

    for (const condition of trigger.conditions) {
      switch (condition.type) {
        case "weekday": {
          const days = condition.value.split(",").map((d) => parseInt(d, 10));
          const today = new Date().getDay();
          if (!days.includes(today)) return false;
          break;
        }
        case "file-matches": {
          if (!filePath || !this.matchesPattern(filePath, condition.value)) return false;
          break;
        }
        case "tag-exists": {
          // Would need to read file metadata — skip for now
          break;
        }
      }
    }
    return true;
  }

  // ─── Trigger Execution ───────────────────────────────────────────────

  /**
   * Execute a trigger by creating an isolated agent session.
   */
  private async executeTrigger(context: TriggerContext): Promise<void> {
    const { trigger } = context;

    // Safety checks
    this.resetDailyCountIfNeeded();
    if (this.dailyRunCount >= this.safetyLimits.maxDailyRuns) {
      console.warn(`[TriggerService] Daily run limit (${this.safetyLimits.maxDailyRuns}) reached, skipping: ${trigger.name}`);
      new Notice(`Claw: Daily trigger limit reached (${this.safetyLimits.maxDailyRuns}). Skipping: ${trigger.name}`);
      return;
    }

    // Don't re-run if already running
    if (this.runningTriggers.has(trigger.id)) {
      console.log(`[TriggerService] Trigger ${trigger.name} is already running, skipping`);
      return;
    }

    // Log start
    let runRowId: number | undefined;
    if (this.db) {
      runRowId = this.db.recordTriggerStart(trigger.id, trigger.name);
    }

    const abortController = new AbortController();
    this.runningTriggers.set(trigger.id, abortController);

    // Timeout
    const timeoutTimer = setTimeout(() => {
      abortController.abort();
    }, this.safetyLimits.executionTimeoutMs);

    let status: TriggerRunStatus = "success";
    let errorMessage: string | undefined;
    let resultSummary: string | undefined;

    try {
      console.log(`[TriggerService] Executing trigger: ${trigger.name}`);
      new Notice(`Claw: Running trigger "${trigger.name}"...`);

      // Build prompt from action
      const prompt = this.buildPrompt(context);

      // Create isolated agent session with minimal event listener
      let fullResponseText = "";
      const listener: AgentEventListener = (event) => {
        switch (event.type) {
          case "text_chunk":
            fullResponseText += event.text;
            break;
          case "agent_done":
            resultSummary = event.finalText.slice(0, 1000);
            break;
          case "agent_error":
            errorMessage = event.error;
            break;
        }
      };

      const agent = new AgentService(
        {
          ...this.settings,
          // Disable bash if safety limits say so
          enableBash: this.safetyLimits.allowBash ? this.settings.enableBash : false,
        },
        this.app,
        listener,
        this.skills,
        this.onCredentialsUpdated,
        undefined,
        this.db
      );

      await agent.sendMessage(prompt, []);

      this.dailyRunCount++;

    } catch (err: any) {
      if (err.name === "AbortError" || err.message === "Request was aborted") {
        status = abortController.signal.aborted ? "timeout" : "cancelled";
      } else {
        status = "error";
        errorMessage = err.message || String(err);
      }
      console.error(`[TriggerService] Trigger ${trigger.name} failed:`, err);
    } finally {
      clearTimeout(timeoutTimer);
      this.runningTriggers.delete(trigger.id);

      // Log completion
      if (this.db && runRowId !== undefined) {
        this.db.recordTriggerEnd(runRowId, status, undefined, errorMessage, resultSummary);
      }

      // Update trigger stats
      await this.store.update(trigger.id, {
        lastRun: Date.now(),
        runCount: (trigger.runCount || 0) + 1,
      });

      // Show result to user
      if (status === "success" && resultSummary) {
        this.showTriggerResult(trigger.name, resultSummary);
      } else if (status === "error") {
        new Notice(`Claw: Trigger "${trigger.name}" failed: ${errorMessage?.slice(0, 200)}`, 8_000);
      } else if (status === "timeout") {
        new Notice(`Claw: Trigger "${trigger.name}" timed out.`, 8_000);
      } else if (status === "success") {
        new Notice(`Claw: Trigger "${trigger.name}" completed.`, 5_000);
      }
    }
  }

  /**
   * Build the prompt for a trigger execution.
   */
  private buildPrompt(context: TriggerContext): string {
    const { trigger, firedAt, filePath } = context;
    const timeStr = new Date(firedAt).toLocaleString();

    let prompt = "";

    if (trigger.action.type === "run-prompt") {
      prompt = trigger.action.prompt;
    } else if (trigger.action.type === "run-skill") {
      prompt = `Execute the "${trigger.action.skillName}" skill.`;
      if (trigger.action.variables) {
        const vars = Object.entries(trigger.action.variables)
          .map(([k, v]) => `- ${k}: ${v}`)
          .join("\n");
        prompt += `\n\nVariables:\n${vars}`;
      }
    }

    // Add context info
    const contextLines = [
      `[Automated Trigger Execution]`,
      `Trigger: ${trigger.name}`,
      `Event: ${trigger.event.type}`,
      `Time: ${timeStr}`,
    ];

    if (filePath) {
      contextLines.push(`File: ${filePath}`);
    }

    if (context.metadata?.manualRun) {
      contextLines.push(`Note: This is a manual test run.`);
    }

    return `${contextLines.join("\n")}\n\n${prompt}`;
  }

  // ─── Missed Run Detection ────────────────────────────────────────────

  /**
   * Check for triggers that should have run while Obsidian was closed.
   */
  private async checkMissedRuns(): Promise<void> {
    const triggers = this.store.getAll();
    const now = Date.now();

    for (const trigger of triggers) {
      if (!trigger.enabled || !trigger.lastRun) continue;

      if (trigger.event.type === "on-cron") {
        try {
          const cron = CronExpressionParser.parse(trigger.event.expression);
          // Check if there were scheduled runs since lastRun
          const nextAfterLast = cron.next().getTime();
          if (nextAfterLast < now) {
            console.log(`[TriggerService] Missed cron run for: ${trigger.name}`);
            // Execute the missed run
            const context: TriggerContext = {
              trigger,
              firedAt: now,
              metadata: { missedRun: "true" },
            };
            this.executeTrigger(context).catch((err) => {
              console.error(`[TriggerService] Failed to execute missed trigger ${trigger.name}:`, err);
            });
          }
        } catch {
          // Invalid cron expression
        }
      }

      if (trigger.event.type === "on-interval") {
        const missedMs = now - trigger.lastRun;
        const intervalMs = trigger.event.minutes * 60 * 1000;
        if (missedMs > intervalMs * 2) {
          console.log(`[TriggerService] Missed interval run for: ${trigger.name} (${Math.round(missedMs / 60000)}min late)`);
          // Don't auto-execute missed intervals, just log it
        }
      }
    }
  }

  // ─── Result Display ─────────────────────────────────────────────────

  /**
   * Show trigger result in a modal dialog with an "Open in Claw" button.
   */
  private showTriggerResult(triggerName: string, result: string): void {
    // Brief notice first
    new Notice(`Claw: Trigger "${triggerName}" completed. Click the popup to view.`, 5_000);

    // Show modal with full result
    const modal = new TriggerResultModal(this.app, triggerName, result);
    modal.open();
  }

  // ─── Daily Counter ───────────────────────────────────────────────────

  private resetDailyCountIfNeeded(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dailyResetDate) {
      this.dailyRunCount = 0;
      this.dailyResetDate = today;
    }
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// TriggerResultModal — shows trigger execution result with "Open in Claw" button
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

class TriggerResultModal extends Modal {
  private triggerName: string;
  private result: string;

  constructor(app: App, triggerName: string, result: string) {
    super(app);
    this.triggerName = triggerName;
    this.result = result;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    // Header
    contentEl.createEl("h2", { text: `Trigger: ${this.triggerName}` });

    // Timestamp
    const timeEl = contentEl.createEl("div", {
      text: `Completed at ${new Date().toLocaleString()}`,
    });
    timeEl.style.color = "var(--text-muted)";
    timeEl.style.fontSize = "var(--font-smallest)";
    timeEl.style.marginBottom = "12px";

    // Result content
    const resultContainer = contentEl.createDiv();
    resultContainer.style.maxHeight = "400px";
    resultContainer.style.overflow = "auto";
    resultContainer.style.padding = "12px";
    resultContainer.style.borderRadius = "6px";
    resultContainer.style.backgroundColor = "var(--background-secondary)";
    resultContainer.style.whiteSpace = "pre-wrap";
    resultContainer.style.fontSize = "var(--font-small)";
    resultContainer.style.lineHeight = "1.5";
    resultContainer.textContent = this.result;

    // Buttons
    const buttonContainer = contentEl.createDiv();
    buttonContainer.style.marginTop = "16px";
    buttonContainer.style.display = "flex";
    buttonContainer.style.gap = "8px";
    buttonContainer.style.justifyContent = "flex-end";

    const openBtn = buttonContainer.createEl("button", {
      text: "Open in Claw",
      cls: "mod-cta",
    });
    openBtn.addEventListener("click", () => {
      this.close();
      // Open Claw view first
      (this.app as any).commands?.executeCommandById("claw:open-chat");
      // Then inject trigger result as assistant message in a new chat session
      setTimeout(() => {
        this.app.workspace.trigger("claw:trigger-result", {
          triggerName: this.triggerName,
          result: this.result,
        });
      }, 300);
    });

    const closeBtn = buttonContainer.createEl("button", { text: "Close" });
    closeBtn.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
