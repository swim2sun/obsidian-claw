/**
 * DatabaseService — SQLite database for Claw plugin analytics and event tracking.
 *
 * Uses sql.js (WebAssembly SQLite) for cross-platform compatibility (desktop + mobile).
 * Database file is stored at <vault>/.claw/claw.db
 *
 * Tables:
 *   - note_views: tracks when notes are opened/closed and view duration
 *   - task_events: tracks TODO creation, completion, unchecking, deletion
 *   - trigger_runs: logs trigger execution history (Phase 8)
 *   - events: generic extensible event log
 */

import initSqlJs, { type Database } from "sql.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { App, Notice } from "obsidian";
import { PLUGIN_ID, CLAW_DATA_DIR } from "@/constants";

/** Current schema version — increment when adding migrations */
const SCHEMA_VERSION = 1;

/** Database filename */
const DB_FILENAME = "claw.db";

/** Auto-save interval (ms) — persist in-memory DB to disk periodically */
const AUTO_SAVE_INTERVAL_MS = 60_000; // 1 minute

export class DatabaseService {
  private db: Database | null = null;
  private app: App;
  private saveTimer: ReturnType<typeof setInterval> | null = null;
  private dirty = false;

  constructor(app: App) {
    this.app = app;
  }

  /**
   * Initialize the database: load from disk or create new, run migrations, start auto-save.
   */
  async init(): Promise<void> {
    const SQL = await this.loadSqlJs();
    const dbPath = this.getDbPath();
    const dirPath = path.dirname(dbPath);

    // Ensure plugin directory exists
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }

    // Migrate from old location (.claw/claw.db) to new (plugin dir) if needed
    if (!fs.existsSync(dbPath)) {
      const oldPath = this.getOldDbPath();
      if (fs.existsSync(oldPath)) {
        try {
          fs.copyFileSync(oldPath, dbPath);
          fs.unlinkSync(oldPath); // Remove old file
          console.log("[Claw DB] Migrated database from", oldPath, "to", dbPath);
        } catch (err) {
          console.warn("[Claw DB] Failed to migrate database:", err);
        }
      }
    }

    // Load existing DB or create new
    if (fs.existsSync(dbPath)) {
      try {
        const fileBuffer = fs.readFileSync(dbPath);
        this.db = new SQL.Database(fileBuffer);
        console.log("[Claw DB] Loaded existing database from", dbPath);
      } catch (err) {
        console.error("[Claw DB] Failed to load database, creating new:", err);
        this.db = new SQL.Database();
      }
    } else {
      this.db = new SQL.Database();
      console.log("[Claw DB] Created new database");
    }

    // Run migrations
    this.migrate();

    // Save initial state
    this.saveToDisk();

    // Start auto-save timer
    this.saveTimer = setInterval(() => {
      if (this.dirty) {
        this.saveToDisk();
      }
    }, AUTO_SAVE_INTERVAL_MS);
  }

  /**
   * Close the database and stop auto-save. Call on plugin unload.
   */
  close(): void {
    if (this.saveTimer) {
      clearInterval(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.db) {
      // Final save
      this.saveToDisk();
      this.db.close();
      this.db = null;
      console.log("[Claw DB] Database closed");
    }
  }

  // ─── Query API ──────────────────────────────────────────────

  /**
   * Execute a SQL statement that modifies data (INSERT, UPDATE, DELETE).
   * Uses prepare/bind/step/free for reliable parameter binding with sql.js.
   */
  run(sql: string, params?: unknown[]): void {
    this.ensureOpen();
    if (params && params.length > 0) {
      const stmt = this.db!.prepare(sql);
      stmt.bind(params as any);
      stmt.step();
      stmt.free();
    } else {
      this.db!.run(sql);
    }
    this.dirty = true;
  }

  /**
   * Execute a SELECT query and return all rows as objects.
   */
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): T[] {
    this.ensureOpen();
    const stmt = this.db!.prepare(sql);
    if (params && params.length > 0) {
      stmt.bind(params as any);
    }
    const results: T[] = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject() as T);
    }
    stmt.free();
    return results;
  }

  /**
   * Execute a SELECT query and return the first row, or null.
   */
  queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): T | null {
    const results = this.query<T>(sql, params);
    return results.length > 0 ? results[0] : null;
  }

  /**
   * Execute a scalar query (e.g., SELECT COUNT(*) ...) and return the single value.
   */
  scalar<T = number>(
    sql: string,
    params?: unknown[]
  ): T | null {
    this.ensureOpen();
    const stmt = this.db!.prepare(sql);
    if (params && params.length > 0) {
      stmt.bind(params as any);
    }
    if (stmt.step()) {
      const row = stmt.get();
      stmt.free();
      return row[0] as T;
    }
    stmt.free();
    return null;
  }

  // ─── Note Views ─────────────────────────────────────────────

  /**
   * Record a note being opened.
   * @returns The row ID of the inserted record.
   */
  recordNoteOpen(notePath: string): number {
    this.run(
      "INSERT INTO note_views (path, opened_at) VALUES (?, ?)",
      [notePath, Date.now()]
    );
    return this.scalar<number>("SELECT last_insert_rowid()")!;
  }

  /**
   * Record a note being closed (user switched away or closed the file).
   */
  recordNoteClose(rowId: number): void {
    const now = Date.now();
    this.run(
      "UPDATE note_views SET closed_at = ?, duration_ms = (? - opened_at) WHERE id = ? AND closed_at IS NULL",
      [now, now, rowId]
    );
  }

  /**
   * Get recently viewed notes.
   */
  getRecentlyViewed(limit = 10): NoteViewRecord[] {
    return this.query<NoteViewRecord>(
      "SELECT path, opened_at, closed_at, duration_ms FROM note_views ORDER BY opened_at DESC LIMIT ?",
      [limit]
    );
  }

  /**
   * Get most viewed notes in a time period.
   */
  getMostViewed(days = 7, limit = 10): NoteViewStat[] {
    const since = Date.now() - days * 86_400_000;
    return this.query<NoteViewStat>(
      `SELECT path, COUNT(*) as view_count, SUM(COALESCE(duration_ms, 0)) as total_duration_ms
       FROM note_views WHERE opened_at > ? GROUP BY path ORDER BY view_count DESC LIMIT ?`,
      [since, limit]
    );
  }

  /**
   * Get notes not opened in N days (stale notes).
   * Returns paths of notes whose last view was more than N days ago.
   */
  getStaleNotes(days = 30, limit = 50): { path: string; last_viewed: number }[] {
    const cutoff = Date.now() - days * 86_400_000;
    return this.query(
      `SELECT path, MAX(opened_at) as last_viewed FROM note_views
       GROUP BY path HAVING last_viewed < ? ORDER BY last_viewed ASC LIMIT ?`,
      [cutoff, limit]
    );
  }

  // ─── Task Events ────────────────────────────────────────────

  /**
   * Record a task event (created, completed, uncompleted, deleted).
   */
  recordTaskEvent(
    filePath: string,
    taskText: string,
    eventType: TaskEventType,
    lineNumber?: number
  ): void {
    this.run(
      "INSERT INTO task_events (path, task_text, event_type, timestamp, line_number) VALUES (?, ?, ?, ?, ?)",
      [filePath, taskText, eventType, Date.now(), lineNumber ?? null]
    );
  }

  /**
   * Get task completion count in a date range.
   */
  getCompletedCount(startMs: number, endMs: number): number {
    return this.scalar<number>(
      "SELECT COUNT(*) FROM task_events WHERE event_type = 'completed' AND timestamp BETWEEN ? AND ?",
      [startMs, endMs]
    ) ?? 0;
  }

  /**
   * Get task completion rate for a file.
   */
  getCompletionRate(filePath: string): { completed: number; total: number } {
    const completed = this.scalar<number>(
      "SELECT COUNT(*) FROM task_events WHERE path = ? AND event_type = 'completed'",
      [filePath]
    ) ?? 0;
    const total = this.scalar<number>(
      "SELECT COUNT(*) FROM task_events WHERE path = ? AND event_type IN ('created', 'completed')",
      [filePath]
    ) ?? 0;
    return { completed, total };
  }

  /**
   * Get recent task events.
   */
  getRecentTaskEvents(limit = 20): TaskEventRecord[] {
    return this.query<TaskEventRecord>(
      "SELECT path, task_text, event_type, timestamp, line_number FROM task_events ORDER BY timestamp DESC LIMIT ?",
      [limit]
    );
  }

  // ─── Trigger Runs ───────────────────────────────────────────

  /**
   * Record the start of a trigger run.
   * @returns The row ID.
   */
  recordTriggerStart(triggerId: string, triggerName: string): number {
    this.run(
      "INSERT INTO trigger_runs (trigger_id, trigger_name, started_at, status) VALUES (?, ?, ?, 'running')",
      [triggerId, triggerName, Date.now()]
    );
    return this.scalar<number>("SELECT last_insert_rowid()")!;
  }

  /**
   * Record the end of a trigger run.
   */
  recordTriggerEnd(
    rowId: number,
    status: "success" | "error" | "cancelled" | "timeout",
    tokensUsed?: number,
    errorMessage?: string,
    resultSummary?: string
  ): void {
    this.run(
      `UPDATE trigger_runs SET finished_at = ?, status = ?, tokens_used = ?, error_message = ?, result_summary = ?
       WHERE id = ?`,
      [Date.now(), status, tokensUsed ?? 0, errorMessage ?? null, resultSummary ?? null, rowId]
    );
  }

  // ─── Generic Events ─────────────────────────────────────────

  /**
   * Record a generic event.
   */
  recordEvent(type: string, eventPath?: string, metadata?: Record<string, unknown>): void {
    this.run(
      "INSERT INTO events (type, path, timestamp, metadata) VALUES (?, ?, ?, ?)",
      [type, eventPath ?? null, Date.now(), metadata ? JSON.stringify(metadata) : null]
    );
  }

  // ─── Maintenance ────────────────────────────────────────────

  /**
   * Clean up old records to keep the database size manageable.
   */
  cleanup(noteViewRetentionDays = 90, eventRetentionDays = 30, triggerRetentionDays = 90): void {
    const noteViewCutoff = Date.now() - noteViewRetentionDays * 86_400_000;
    const eventCutoff = Date.now() - eventRetentionDays * 86_400_000;
    const triggerCutoff = Date.now() - triggerRetentionDays * 86_400_000;

    this.run("DELETE FROM note_views WHERE opened_at < ?", [noteViewCutoff]);
    this.run("DELETE FROM events WHERE timestamp < ?", [eventCutoff]);
    this.run("DELETE FROM trigger_runs WHERE started_at < ?", [triggerCutoff]);

    // Vacuum to reclaim space
    this.db!.run("VACUUM");
    this.dirty = true;

    console.log("[Claw DB] Cleanup completed");
  }

  /**
   * Get database file size in bytes.
   */
  getDbFileSize(): number {
    const dbPath = this.getDbPath();
    if (fs.existsSync(dbPath)) {
      return fs.statSync(dbPath).size;
    }
    return 0;
  }

  // ─── Internal ───────────────────────────────────────────────

  private async loadSqlJs() {
    // Find the wasm file in the plugin directory
    const pluginDir = this.getPluginDir();
    const wasmPath = path.join(pluginDir, "sql-wasm.wasm");

    if (fs.existsSync(wasmPath)) {
      const fileBuffer = fs.readFileSync(wasmPath);
      const wasmBinary = fileBuffer.buffer.slice(
        fileBuffer.byteOffset,
        fileBuffer.byteOffset + fileBuffer.byteLength
      ) as ArrayBuffer;
      return initSqlJs({ wasmBinary });
    }

    // Fallback: try to load without wasm (will use asm.js internally)
    console.warn("[Claw DB] sql-wasm.wasm not found at", wasmPath, "— falling back to default");
    return initSqlJs();
  }

  private getPluginDir(): string {
    const vaultPath = (this.app.vault.adapter as any).getBasePath();
    return path.join(vaultPath, ".obsidian", "plugins", PLUGIN_ID);
  }

  private getVaultPath(): string {
    return (this.app.vault.adapter as any).getBasePath();
  }

  private getDbPath(): string {
    // Store in plugin directory (local, not synced) instead of .claw/ (synced)
    return path.join(this.getPluginDir(), DB_FILENAME);
  }

  /**
   * Get the old database path (for migration from .claw/ to plugin dir).
   */
  private getOldDbPath(): string {
    return path.join(this.getVaultPath(), CLAW_DATA_DIR, DB_FILENAME);
  }

  private saveToDisk(): void {
    if (!this.db) return;
    try {
      const data = this.db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(this.getDbPath(), buffer);
      this.dirty = false;
    } catch (err) {
      console.error("[Claw DB] Failed to save database:", err);
    }
  }

  private ensureOpen(): void {
    if (!this.db) {
      throw new Error("[Claw DB] Database is not initialized. Call init() first.");
    }
  }

  /**
   * Run schema migrations based on version number.
   */
  private migrate(): void {
    // Create version tracking table
    this.db!.run(`
      CREATE TABLE IF NOT EXISTS _schema_version (
        version INTEGER NOT NULL
      )
    `);

    const versionRow = this.db!.exec("SELECT version FROM _schema_version LIMIT 1");
    const currentVersion = versionRow.length > 0 ? (versionRow[0].values[0][0] as number) : 0;

    if (currentVersion < SCHEMA_VERSION) {
      console.log(`[Claw DB] Migrating from v${currentVersion} to v${SCHEMA_VERSION}`);
      this.runMigrations(currentVersion);

      // Update version — use DELETE + INSERT to avoid any partial state issues
      this.db!.run("DELETE FROM _schema_version");
      this.db!.run(`INSERT INTO _schema_version (version) VALUES (${SCHEMA_VERSION})`);
      this.dirty = true;
    }
  }

  private runMigrations(fromVersion: number): void {
    if (fromVersion < 1) {
      this.migrateV1();
    }
    // Future: if (fromVersion < 2) { this.migrateV2(); }
  }

  /**
   * V1 schema: initial tables.
   */
  private migrateV1(): void {
    this.db!.run(`
      CREATE TABLE IF NOT EXISTS note_views (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        closed_at INTEGER,
        duration_ms INTEGER
      )
    `);
    this.db!.run("CREATE INDEX IF NOT EXISTS idx_note_views_path ON note_views(path)");
    this.db!.run("CREATE INDEX IF NOT EXISTS idx_note_views_opened ON note_views(opened_at)");

    this.db!.run(`
      CREATE TABLE IF NOT EXISTS task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL,
        task_text TEXT NOT NULL,
        event_type TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        line_number INTEGER
      )
    `);
    this.db!.run("CREATE INDEX IF NOT EXISTS idx_task_events_type ON task_events(event_type)");
    this.db!.run("CREATE INDEX IF NOT EXISTS idx_task_events_timestamp ON task_events(timestamp)");

    this.db!.run(`
      CREATE TABLE IF NOT EXISTS trigger_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trigger_id TEXT NOT NULL,
        trigger_name TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        status TEXT NOT NULL,
        tokens_used INTEGER DEFAULT 0,
        error_message TEXT,
        result_summary TEXT
      )
    `);
    this.db!.run("CREATE INDEX IF NOT EXISTS idx_trigger_runs_trigger ON trigger_runs(trigger_id)");

    this.db!.run(`
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        path TEXT,
        timestamp INTEGER NOT NULL,
        metadata TEXT
      )
    `);
    this.db!.run("CREATE INDEX IF NOT EXISTS idx_events_type ON events(type)");
    this.db!.run("CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp)");

    console.log("[Claw DB] V1 schema created (note_views, task_events, trigger_runs, events)");
  }
}

// ─── Types ──────────────────────────────────────────────────

export type TaskEventType = "created" | "completed" | "uncompleted" | "deleted";

export interface NoteViewRecord {
  path: string;
  opened_at: number;
  closed_at: number | null;
  duration_ms: number | null;
}

export interface NoteViewStat {
  path: string;
  view_count: number;
  total_duration_ms: number;
}

export interface TaskEventRecord {
  path: string;
  task_text: string;
  event_type: TaskEventType;
  timestamp: number;
  line_number: number | null;
}
