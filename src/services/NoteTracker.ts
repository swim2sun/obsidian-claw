/**
 * NoteTracker — tracks note open/close events and view duration.
 *
 * Listens to Obsidian workspace events:
 *   - 'file-open': when a file is opened
 *   - 'active-leaf-change': when the active pane changes
 *
 * Records are stored in the SQLite note_views table via DatabaseService.
 */

import { App, TFile, type EventRef, WorkspaceLeaf } from "obsidian";
import { DatabaseService } from "./DatabaseService";

export class NoteTracker {
  private app: App;
  private db: DatabaseService;

  /** Current active note tracking state */
  private currentNoteRowId: number | null = null;
  private currentNotePath: string | null = null;

  /** Event references for cleanup */
  private eventRefs: EventRef[] = [];

  constructor(app: App, db: DatabaseService) {
    this.app = app;
    this.db = db;
  }

  /**
   * Start tracking note views. Call during plugin load.
   */
  start(): void {
    // Track file-open events
    const fileOpenRef = this.app.workspace.on("file-open", (file: TFile | null) => {
      this.handleFileOpen(file);
    });
    this.eventRefs.push(fileOpenRef);

    // Track active leaf changes (covers split panes, tab switches)
    const leafChangeRef = this.app.workspace.on(
      "active-leaf-change",
      (leaf: WorkspaceLeaf | null) => {
        if (leaf) {
          const view = leaf.view;
          // FileView (MarkdownView, etc.) has a `file` property
          const file = (view as any)?.file;
          if (file instanceof TFile) {
            this.handleFileOpen(file);
          } else {
            // Switched to a non-file view (e.g. settings, graph)
            this.closeCurrentNote();
          }
        }
      }
    );
    this.eventRefs.push(leafChangeRef);

    // Record the currently active file on startup
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile) {
      this.handleFileOpen(activeFile);
    }

    console.log("[Claw NoteTracker] Started");
  }

  /**
   * Stop tracking. Call during plugin unload.
   */
  stop(): void {
    // Close the currently tracked note
    this.closeCurrentNote();

    // Unregister events
    for (const ref of this.eventRefs) {
      this.app.workspace.offref(ref);
    }
    this.eventRefs = [];

    console.log("[Claw NoteTracker] Stopped");
  }

  // ─── Query Helpers (delegating to DatabaseService) ──────────

  getRecentlyViewed(limit = 10) {
    return this.db.getRecentlyViewed(limit);
  }

  getMostViewed(days = 7, limit = 10) {
    return this.db.getMostViewed(days, limit);
  }

  getStaleNotes(days = 30, limit = 50) {
    return this.db.getStaleNotes(days, limit);
  }

  // ─── Internal ───────────────────────────────────────────────

  private handleFileOpen(file: TFile | null): void {
    if (!file) {
      this.closeCurrentNote();
      return;
    }

    // Same note — no action needed
    if (file.path === this.currentNotePath) {
      return;
    }

    // Close previous note
    this.closeCurrentNote();

    // Only track markdown files
    if (file.extension !== "md") {
      return;
    }

    // Open new tracking record
    try {
      this.currentNoteRowId = this.db.recordNoteOpen(file.path);
      this.currentNotePath = file.path;
    } catch (err) {
      console.error("[Claw NoteTracker] Failed to record note open:", err);
    }
  }

  private closeCurrentNote(): void {
    if (this.currentNoteRowId !== null) {
      try {
        this.db.recordNoteClose(this.currentNoteRowId);
      } catch (err) {
        console.error("[Claw NoteTracker] Failed to record note close:", err);
      }
      this.currentNoteRowId = null;
      this.currentNotePath = null;
    }
  }
}
