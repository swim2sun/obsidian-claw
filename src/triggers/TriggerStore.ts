/**
 * TriggerStore — manages persistence of trigger definitions in `.claw/triggers.json`.
 */

import type { App } from "obsidian";
import { logger } from "@/utils/logger";
import type { Trigger } from "./types";
import { CLAW_DATA_DIR } from "@/constants";

const TRIGGERS_FILE = `${CLAW_DATA_DIR}/triggers.json`;

export class TriggerStore {
  private app: App;
  private triggers: Trigger[] = [];
  private loaded = false;

  constructor(app: App) {
    this.app = app;
  }

  /**
   * Load triggers from disk. Call once on plugin startup.
   */
  async load(): Promise<Trigger[]> {
    try {
      const exists = await this.app.vault.adapter.exists(TRIGGERS_FILE);
      if (exists) {
        const raw = await this.app.vault.adapter.read(TRIGGERS_FILE);
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.triggers = parsed;
        }
      }
    } catch (err) {
      logger.error("Failed to load triggers:", err);
      this.triggers = [];
    }
    this.loaded = true;
    return this.triggers;
  }

  /**
   * Save triggers to disk.
   */
  async save(): Promise<void> {
    try {
      // Ensure .claw directory exists
      const dirExists = await this.app.vault.adapter.exists(CLAW_DATA_DIR);
      if (!dirExists) {
        await this.app.vault.adapter.mkdir(CLAW_DATA_DIR);
      }
      const json = JSON.stringify(this.triggers, null, 2);
      await this.app.vault.adapter.write(TRIGGERS_FILE, json);
    } catch (err) {
      logger.error("Failed to save triggers:", err);
    }
  }

  /**
   * Get all triggers.
   */
  getAll(): Trigger[] {
    return [...this.triggers];
  }

  /**
   * Get a trigger by ID.
   */
  get(id: string): Trigger | undefined {
    return this.triggers.find((t) => t.id === id);
  }

  /**
   * Add a new trigger and save.
   */
  async add(trigger: Trigger): Promise<void> {
    this.triggers.push(trigger);
    await this.save();
  }

  /**
   * Update an existing trigger by ID and save.
   */
  async update(id: string, updates: Partial<Trigger>): Promise<void> {
    const idx = this.triggers.findIndex((t) => t.id === id);
    if (idx >= 0) {
      this.triggers[idx] = { ...this.triggers[idx], ...updates };
      await this.save();
    }
  }

  /**
   * Remove a trigger by ID and save.
   */
  async remove(id: string): Promise<void> {
    this.triggers = this.triggers.filter((t) => t.id !== id);
    await this.save();
  }

  /**
   * Generate a unique trigger ID.
   */
  generateId(): string {
    return `trigger-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
