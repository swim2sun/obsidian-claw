import { Plugin, WorkspaceLeaf } from "obsidian";
import { CHAT_VIEWTYPE } from "@/constants";
import { PiAgentView } from "@/components/PiAgentView";
import { PiAgentSettingTab } from "@/settings/SettingsTab";
import { DEFAULT_SETTINGS, type PiAgentSettings } from "@/types";
import type { Skill, SkillDiagnostic } from "@/skills/types";
import { loadSkills, installDefaultSkills, SKILLS_DIR } from "@/skills/SkillsLoader";

export default class PiAgentPlugin extends Plugin {
  settings: PiAgentSettings = DEFAULT_SETTINGS;

  /** Currently loaded skills */
  skills: Skill[] = [];
  /** Diagnostics from last skill load */
  skillDiagnostics: SkillDiagnostic[] = [];

  async onload() {
    // Load settings
    await this.loadSettings();

    // Install default skills on first run (creates .pi/skills/ with bundled skills)
    this.ensureDefaultSkills();

    // Load skills from vault
    this.reloadSkills();

    // Register the chat view
    this.registerView(CHAT_VIEWTYPE, (leaf: WorkspaceLeaf) => {
      return new PiAgentView(leaf, this);
    });

    // Register commands
    this.addCommand({
      id: "open-chat",
      name: "Open Chat",
      callback: () => {
        this.activateView();
      },
    });

    this.addCommand({
      id: "new-chat",
      name: "New Chat",
      callback: () => {
        this.activateView();
        // TODO: Send new chat event
      },
    });

    // Register settings tab
    this.addSettingTab(new PiAgentSettingTab(this.app, this));

    // Watch for skill file changes (hot reload)
    this.registerSkillsFileWatcher();

    // Open chat view on startup (right sidebar)
    this.app.workspace.onLayoutReady(() => {
      this.activateView();
    });
  }

  async onunload() {
    // Clean up views
    this.app.workspace.detachLeavesOfType(CHAT_VIEWTYPE);
  }

  /**
   * Install default skills if the .pi/skills/ directory doesn't exist yet.
   */
  private ensureDefaultSkills(): void {
    const vaultPath = this.getVaultPath();
    console.log(`[Pi Agent] Vault path: "${vaultPath}"`);
    if (!vaultPath) {
      console.warn("[Pi Agent] Could not determine vault path, skipping default skills");
      return;
    }

    try {
      const created = installDefaultSkills(vaultPath);
      if (created > 0) {
        console.log(
          `[Pi Agent] Installed ${created} default skill(s) in ${SKILLS_DIR}/`
        );
      } else {
        console.log("[Pi Agent] Default skills already installed or up to date");
      }
    } catch (error) {
      console.warn("[Pi Agent] Failed to install default skills:", error);
    }
  }

  /**
   * Reload skills from the vault's .pi/skills/ directory.
   */
  reloadSkills(): void {
    const vaultPath = this.getVaultPath();
    if (!vaultPath) {
      console.warn("[Pi Agent] Could not determine vault path, skipping skills reload");
      return;
    }

    const result = loadSkills(vaultPath, this.settings.disabledSkills);
    this.skills = result.skills;
    this.skillDiagnostics = result.diagnostics;

    console.log(
      `[Pi Agent] Loaded ${this.skills.length} skill(s)${this.skills.length > 0 ? ": " + this.skills.map((s) => s.name).join(", ") : ""}`
    );

    if (this.skillDiagnostics.length > 0) {
      console.warn(
        "[Pi Agent] Skill diagnostics:",
        this.skillDiagnostics
      );
    }

    // Notify listeners (e.g. Chat component) that skills have changed
    this.app.workspace.trigger("pi-agent:skills-updated", this.skills);
  }

  /**
   * Get the vault's base path on disk.
   */
  private getVaultPath(): string {
    return (this.app.vault.adapter as any).basePath || "";
  }

  /**
   * Register file watchers for hot-reloading skills when .pi/skills/ changes.
   */
  private registerSkillsFileWatcher(): void {
    // Debounce to avoid rapid reloads
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedReload = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        this.reloadSkills();
      }, 500);
    };

    // Watch for file changes within .pi/skills/
    const isSkillPath = (path: string): boolean => {
      return path.startsWith(SKILLS_DIR);
    };

    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (isSkillPath(file.path)) debouncedReload();
      })
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (isSkillPath(file.path)) debouncedReload();
      })
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (isSkillPath(file.path)) debouncedReload();
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (isSkillPath(file.path) || isSkillPath(oldPath)) debouncedReload();
      })
    );
  }

  /** Open the Pi Agent chat panel in the right sidebar */
  async activateView() {
    const { workspace } = this.app;

    let leaf: WorkspaceLeaf | null = null;
    const leaves = workspace.getLeavesOfType(CHAT_VIEWTYPE);

    if (leaves.length > 0) {
      // View already exists, reveal it
      leaf = leaves[0];
    } else {
      // Create new view in right sidebar
      leaf = workspace.getRightLeaf(false);
      if (leaf) {
        await leaf.setViewState({
          type: CHAT_VIEWTYPE,
          active: true,
        });
      }
    }

    if (leaf) {
      workspace.revealLeaf(leaf);
    }
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());

    // Migrate old boolean bashConfirmation to new BashConfirmMode
    if (typeof this.settings.bashConfirmation === "boolean") {
      this.settings.bashConfirmation = (this.settings.bashConfirmation as unknown as boolean)
        ? "always"
        : "off";
      await this.saveData(this.settings);
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}
