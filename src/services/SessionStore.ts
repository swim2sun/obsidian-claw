/**
 * SessionStore — persists chat sessions to the Obsidian vault.
 *
 * Sessions are stored as JSON files in <vault>/.claw/sessions/.
 * Each session has a unique ID, title, timestamps, and full conversation history.
 */

import type { App } from "obsidian";
import type { AgentConversationMessage } from "@/services/agentTypes";
import type { ChatMessage } from "@/types";

// ─── Types ────────────────────────────────────────────────────────────────

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** UI-facing messages (for display) */
  messages: ChatMessage[];
  /** Internal agent conversation (for continuing the agent loop) */
  conversation: AgentConversationMessage[];
  /** Compaction summary from context compression (if any) */
  compactionSummary?: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  /** First line of the first user message (preview) */
  preview: string;
}

// ─── Constants ────────────────────────────────────────────────────────────

const SESSIONS_DIR = ".claw/sessions";
const INDEX_FILE = ".claw/sessions/_index.json";
const MAX_SESSIONS = 100;

// ─── SessionStore ─────────────────────────────────────────────────────────

export class SessionStore {
  private app: App;
  private vaultPath: string;
  private fs: typeof import("node:fs");
  private path: typeof import("node:path");

  constructor(app: App) {
    this.app = app;
    this.vaultPath = (app.vault.adapter as any).basePath || "";
    this.fs = require("node:fs");
    this.path = require("node:path");
    this.ensureDir();
  }

  private ensureDir(): void {
    const dir = this.path.join(this.vaultPath, SESSIONS_DIR);
    if (!this.fs.existsSync(dir)) {
      this.fs.mkdirSync(dir, { recursive: true });
    }
  }

  /**
   * Generate a unique session ID.
   */
  private generateId(): string {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /**
   * Get file path for a session.
   */
  private sessionPath(id: string): string {
    return this.path.join(this.vaultPath, SESSIONS_DIR, `${id}.json`);
  }

  /**
   * Derive a title from the first user message.
   */
  static deriveTitle(messages: ChatMessage[]): string {
    const firstUser = messages.find((m) => m.sender === "user");
    if (!firstUser) return "New Chat";
    const text = firstUser.content.trim();
    // Strip @[[...]] references and /skill: prefixes for cleaner titles
    const cleaned = text
      .replace(/@\[\[[^\]]+\]\]/g, "")
      .replace(/@active/g, "")
      .replace(/\/skill:\S+/g, "")
      .trim();
    if (!cleaned) return "New Chat";
    return cleaned.length > 60 ? cleaned.slice(0, 57) + "..." : cleaned;
  }

  // ─── CRUD Operations ───────────────────────────────────────────────────

  /**
   * Create a new session.
   */
  createSession(
    messages: ChatMessage[] = [],
    conversation: AgentConversationMessage[] = []
  ): ChatSession {
    const session: ChatSession = {
      id: this.generateId(),
      title: SessionStore.deriveTitle(messages),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages,
      conversation,
    };
    this.saveSession(session);
    return session;
  }

  /**
   * Save a session to disk.
   */
  saveSession(session: ChatSession): void {
    session.updatedAt = Date.now();
    if (session.title === "New Chat" && session.messages.length > 0) {
      session.title = SessionStore.deriveTitle(session.messages);
    }
    try {
      const filePath = this.sessionPath(session.id);
      this.fs.writeFileSync(filePath, JSON.stringify(session, null, 2), "utf-8");
    } catch (error) {
      console.error("[SessionStore] Failed to save session:", error);
    }
  }

  /**
   * Load a session by ID.
   */
  loadSession(id: string): ChatSession | null {
    try {
      const filePath = this.sessionPath(id);
      if (!this.fs.existsSync(filePath)) return null;
      const data = this.fs.readFileSync(filePath, "utf-8");
      return JSON.parse(data) as ChatSession;
    } catch (error) {
      console.error("[SessionStore] Failed to load session:", error);
      return null;
    }
  }

  /**
   * Delete a session.
   */
  deleteSession(id: string): void {
    try {
      const filePath = this.sessionPath(id);
      if (this.fs.existsSync(filePath)) {
        this.fs.unlinkSync(filePath);
      }
    } catch (error) {
      console.error("[SessionStore] Failed to delete session:", error);
    }
  }

  /**
   * Rename a session.
   */
  renameSession(id: string, newTitle: string): void {
    const session = this.loadSession(id);
    if (session) {
      session.title = newTitle;
      this.saveSession(session);
    }
  }

  /**
   * List all sessions, sorted by most recently updated.
   */
  listSessions(): SessionSummary[] {
    try {
      const dir = this.path.join(this.vaultPath, SESSIONS_DIR);
      const files = this.fs.readdirSync(dir).filter(
        (f: string) => f.endsWith(".json") && !f.startsWith("_")
      );

      const summaries: SessionSummary[] = [];
      for (const file of files) {
        try {
          const filePath = this.path.join(dir, file);
          const data = this.fs.readFileSync(filePath, "utf-8");
          const session = JSON.parse(data) as ChatSession;
          const firstUser = session.messages.find((m) => m.sender === "user");
          summaries.push({
            id: session.id,
            title: session.title,
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
            messageCount: session.messages.length,
            preview: firstUser?.content.slice(0, 80) || "",
          });
        } catch {
          // Skip malformed session files
        }
      }

      // Sort by most recently updated
      summaries.sort((a, b) => b.updatedAt - a.updatedAt);

      // Enforce max sessions (delete oldest if over limit)
      if (summaries.length > MAX_SESSIONS) {
        const toDelete = summaries.slice(MAX_SESSIONS);
        for (const s of toDelete) {
          this.deleteSession(s.id);
        }
        return summaries.slice(0, MAX_SESSIONS);
      }

      return summaries;
    } catch (error) {
      console.error("[SessionStore] Failed to list sessions:", error);
      return [];
    }
  }
}
