/**
 * TaskTracker — tracks TODO/task completion events in Obsidian notes.
 *
 * Listens to Obsidian's metadataCache 'changed' event to detect when
 * task checkboxes are toggled (created, completed, uncompleted, deleted).
 *
 * A "task" in Obsidian is a list item with a checkbox: `- [ ] text` or `- [x] text`.
 * The metadata cache provides `listItems` with a `task` property:
 *   - task === ' '  → unchecked (pending)
 *   - task === 'x'  → checked (completed)
 *   - task === undefined → not a task (regular list item)
 */

import { App, TFile, type CachedMetadata, type EventRef, type ListItemCache } from "obsidian";
import { DatabaseService, type TaskEventType } from "./DatabaseService";

/** Snapshot of tasks in a single file */
interface TaskSnapshot {
  /** Map of line number → task state */
  tasks: Map<number, { text: string; checked: boolean }>;
  /** File content lines (for extracting task text) */
  lines: string[];
}

export class TaskTracker {
  private app: App;
  private db: DatabaseService;

  /** Cache of known task states per file path */
  private snapshots: Map<string, TaskSnapshot> = new Map();

  /** Event references for cleanup */
  private eventRefs: EventRef[] = [];

  /** Debounce timer for file changes */
  private debounceTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();

  /** Debounce delay in ms */
  private static readonly DEBOUNCE_MS = 500;

  constructor(app: App, db: DatabaseService) {
    this.app = app;
    this.db = db;
  }

  /**
   * Start tracking task events. Call during plugin load.
   */
  start(): void {
    // Build initial snapshots for all markdown files
    this.buildInitialSnapshots();

    // Listen for metadata cache changes
    // The 'changed' callback receives (file, data, cache) where data is the file content
    const cacheRef = this.app.metadataCache.on(
      "changed",
      (file: TFile, data: string, cache: CachedMetadata) => {
        this.handleCacheChanged(file, data, cache);
      }
    );
    this.eventRefs.push(cacheRef);

    // Listen for file deletions
    const deleteRef = this.app.vault.on("delete", (file) => {
      if (file instanceof TFile && file.extension === "md") {
        this.handleFileDeleted(file);
      }
    });
    this.eventRefs.push(deleteRef);

    // Listen for file renames
    const renameRef = this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof TFile && file.extension === "md") {
        const snap = this.snapshots.get(oldPath);
        if (snap) {
          this.snapshots.delete(oldPath);
          this.snapshots.set(file.path, snap);
        }
      }
    });
    this.eventRefs.push(renameRef);

    console.log("[Claw TaskTracker] Started, tracking", this.snapshots.size, "files");
  }

  /**
   * Stop tracking. Call during plugin unload.
   */
  stop(): void {
    // Clear debounce timers
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();

    // Unregister events
    for (const ref of this.eventRefs) {
      this.app.metadataCache.offref(ref);
    }
    this.eventRefs = [];

    this.snapshots.clear();
    console.log("[Claw TaskTracker] Stopped");
  }

  // ─── Query Helpers ──────────────────────────────────────────

  getCompletedCount(startMs: number, endMs: number) {
    return this.db.getCompletedCount(startMs, endMs);
  }

  getCompletionRate(filePath: string) {
    return this.db.getCompletionRate(filePath);
  }

  getRecentTaskEvents(limit = 20) {
    return this.db.getRecentTaskEvents(limit);
  }

  // ─── Internal ───────────────────────────────────────────────

  /**
   * Build initial task snapshots from the existing metadata cache.
   * This runs once at startup — we don't emit events for initial state.
   */
  private async buildInitialSnapshots(): Promise<void> {
    const files = this.app.vault.getMarkdownFiles();
    for (const file of files) {
      const cache = this.app.metadataCache.getFileCache(file);
      if (cache && cache.listItems?.some(item => item.task !== undefined)) {
        try {
          const content = await this.app.vault.cachedRead(file);
          const lines = content.split("\n");
          const snapshot = this.extractTaskSnapshot(cache, lines);
          if (snapshot.tasks.size > 0) {
            this.snapshots.set(file.path, snapshot);
          }
        } catch {
          // File might not be readable — skip
        }
      }
    }
  }

  /**
   * Handle a metadata cache change for a file.
   * Debounced to avoid rapid-fire events from typing.
   */
  private handleCacheChanged(file: TFile, data: string, cache: CachedMetadata): void {
    if (file.extension !== "md") return;

    // Clear existing debounce timer for this file
    const existingTimer = this.debounceTimers.get(file.path);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const lines = data.split("\n");

    // Debounce the actual diff
    const timer = setTimeout(() => {
      this.debounceTimers.delete(file.path);
      this.diffAndRecord(file.path, cache, lines);
    }, TaskTracker.DEBOUNCE_MS);

    this.debounceTimers.set(file.path, timer);
  }

  /**
   * Compare old snapshot with new cache, detect and record task changes.
   */
  private diffAndRecord(filePath: string, cache: CachedMetadata, lines: string[]): void {
    const newSnapshot = this.extractTaskSnapshot(cache, lines);
    const oldSnapshot = this.snapshots.get(filePath);

    if (!oldSnapshot) {
      // First time seeing this file's tasks — record all as "created"
      if (newSnapshot.tasks.size > 0) {
        for (const [line, task] of newSnapshot.tasks) {
          const eventType: TaskEventType = task.checked ? "completed" : "created";
          this.db.recordTaskEvent(filePath, task.text, eventType, line);
        }
        this.snapshots.set(filePath, newSnapshot);
      }
      return;
    }

    // Diff old vs new
    // Match by text content (normalized) since line numbers can shift when editing
    const oldByText = new Map<string, { line: number; checked: boolean }>();
    for (const [line, task] of oldSnapshot.tasks) {
      oldByText.set(task.text.trim(), { line, checked: task.checked });
    }

    const newByText = new Map<string, { line: number; checked: boolean }>();
    for (const [line, task] of newSnapshot.tasks) {
      newByText.set(task.text.trim(), { line, checked: task.checked });
    }

    // Detect state changes and new tasks
    for (const [text, newState] of newByText) {
      const oldState = oldByText.get(text);
      if (!oldState) {
        // New task
        const eventType: TaskEventType = newState.checked ? "completed" : "created";
        this.db.recordTaskEvent(filePath, text, eventType, newState.line);
      } else if (oldState.checked !== newState.checked) {
        // Checkbox state changed
        const eventType: TaskEventType = newState.checked ? "completed" : "uncompleted";
        this.db.recordTaskEvent(filePath, text, eventType, newState.line);
      }
    }

    // Detect deleted tasks
    for (const [text, oldState] of oldByText) {
      if (!newByText.has(text)) {
        this.db.recordTaskEvent(filePath, text, "deleted", oldState.line);
      }
    }

    // Update snapshot
    if (newSnapshot.tasks.size > 0) {
      this.snapshots.set(filePath, newSnapshot);
    } else {
      this.snapshots.delete(filePath);
    }
  }

  /**
   * Handle file deletion — record any remaining tasks as deleted.
   */
  private handleFileDeleted(file: TFile): void {
    const snapshot = this.snapshots.get(file.path);
    if (snapshot) {
      for (const [line, task] of snapshot.tasks) {
        this.db.recordTaskEvent(file.path, task.text, "deleted", line);
      }
      this.snapshots.delete(file.path);
    }
  }

  /**
   * Extract a TaskSnapshot from Obsidian's cached metadata + file content lines.
   */
  private extractTaskSnapshot(cache: CachedMetadata, lines: string[]): TaskSnapshot {
    const tasks = new Map<number, { text: string; checked: boolean }>();

    if (cache.listItems) {
      for (const item of cache.listItems) {
        // item.task is defined for checkbox list items:
        //   ' ' = unchecked, 'x' = checked, other chars = custom states
        if (item.task !== undefined) {
          const lineNum = item.position.start.line;
          const checked = item.task === "x" || item.task === "X";

          // Extract actual text from the file content
          const rawLine = lines[lineNum] ?? "";
          // Strip leading whitespace, list marker (- or *), and checkbox [x]/[ ]
          const text = rawLine
            .replace(/^\s*[-*]\s*\[.\]\s*/, "")
            .trim();

          if (text) {
            tasks.set(lineNum, { text, checked });
          }
        }
      }
    }

    return { tasks, lines };
  }
}
