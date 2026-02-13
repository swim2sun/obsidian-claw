import { Modal, Notice, Plugin, Setting, WorkspaceLeaf } from "obsidian";
import { CHAT_VIEWTYPE } from "@/constants";
import { PiAgentView } from "@/components/PiAgentView";
import { PiAgentSettingTab } from "@/settings/SettingsTab";
import { DEFAULT_SETTINGS, type PiAgentSettings } from "@/types";
import type { Skill, SkillDiagnostic } from "@/skills/types";
import { loadSkills, installDefaultSkills, createSkillTemplate, SKILLS_DIR } from "@/skills/SkillsLoader";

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

    // ── Skill management commands ────────────────────────────────────

    this.addCommand({
      id: "create-skill",
      name: "Create New Skill",
      callback: () => {
        new CreateSkillModal(this.app, this).open();
      },
    });

    this.addCommand({
      id: "reload-skills",
      name: "Reload Skills",
      callback: () => {
        this.reloadSkills();
        new Notice(
          this.skills.length > 0
            ? `Loaded ${this.skills.length} skill(s): ${this.skills.map((s) => s.name).join(", ")}`
            : "No skills found. Create skills in .pi/skills/"
        );
      },
    });

    this.addCommand({
      id: "open-skills-folder",
      name: "Open Skills Folder",
      callback: async () => {
        const vaultPath = this.getVaultPath();
        if (!vaultPath) {
          new Notice("Cannot determine vault path.");
          return;
        }
        const path = require("node:path") as typeof import("node:path");
        const fs = require("node:fs") as typeof import("node:fs");
        const skillsDir = path.join(vaultPath, SKILLS_DIR);
        // Create the directory if it doesn't exist
        if (!fs.existsSync(skillsDir)) {
          fs.mkdirSync(skillsDir, { recursive: true });
        }
        // Open in system file manager
        const { shell } = (window as any).require("electron").remote || (window as any).require("@electron/remote") || {};
        if (shell) {
          shell.openPath(skillsDir);
        } else {
          // Fallback: use Node.js child_process
          const { exec } = require("node:child_process") as typeof import("node:child_process");
          const platform = process.platform;
          if (platform === "darwin") exec(`open "${skillsDir}"`);
          else if (platform === "win32") exec(`explorer "${skillsDir}"`);
          else exec(`xdg-open "${skillsDir}"`);
        }
      },
    });

    this.addCommand({
      id: "list-skills",
      name: "List Skills",
      callback: () => {
        if (this.skills.length === 0) {
          new Notice("No skills loaded. Use 'Pi Agent: Create New Skill' to add one.");
          return;
        }
        const lines = this.skills.map(
          (s) => `• ${s.name} — ${s.description}`
        );
        new Notice(lines.join("\n"), 8000);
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

// ─── Create Skill Modal ──────────────────────────────────────────────────

class CreateSkillModal extends Modal {
  private plugin: PiAgentPlugin;
  private skillName = "";
  private skillDescription = "";

  constructor(app: import("obsidian").App, plugin: PiAgentPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl("h2", { text: "Create New Skill" });
    contentEl.createEl("p", {
      text: "Skills are Markdown files with instructions that the agent follows for specific tasks.",
      cls: "setting-item-description",
    });

    new Setting(contentEl)
      .setName("Skill Name")
      .setDesc("Lowercase letters, numbers, and hyphens only (e.g. code-review)")
      .addText((text) =>
        text
          .setPlaceholder("my-skill")
          .onChange((value) => {
            this.skillName = value
              .toLowerCase()
              .replace(/[^a-z0-9-]/g, "-")
              .replace(/--+/g, "-")
              .replace(/^-|-$/g, "");
          })
      );

    new Setting(contentEl)
      .setName("Description")
      .setDesc("Brief description shown in the system prompt and autocomplete")
      .addTextArea((text) =>
        text
          .setPlaceholder("Describe what this skill does...")
          .onChange((value) => {
            this.skillDescription = value;
          })
      );

    new Setting(contentEl)
      .addButton((btn) =>
        btn
          .setButtonText("Create")
          .setCta()
          .onClick(() => this.handleCreate())
      )
      .addButton((btn) =>
        btn.setButtonText("Cancel").onClick(() => this.close())
      );
  }

  private handleCreate(): void {
    // Validate
    if (!this.skillName) {
      new Notice("Skill name is required.");
      return;
    }
    if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(this.skillName) && this.skillName.length > 1) {
      new Notice("Name must be lowercase letters, numbers, and hyphens. Cannot start/end with hyphen.");
      return;
    }
    if (!this.skillDescription.trim()) {
      new Notice("Description is required.");
      return;
    }

    // Check for duplicates
    if (this.plugin.skills.some((s) => s.name === this.skillName)) {
      new Notice(`Skill "${this.skillName}" already exists.`);
      return;
    }

    const vaultPath = (this.app.vault.adapter as any).basePath || "";
    if (!vaultPath) {
      new Notice("Cannot determine vault path.");
      return;
    }

    try {
      const path = require("node:path") as typeof import("node:path");
      const skillDir = path.join(vaultPath, SKILLS_DIR, this.skillName);
      createSkillTemplate(skillDir, this.skillName, this.skillDescription.trim());
      this.plugin.reloadSkills();
      new Notice(`Skill "${this.skillName}" created! Edit at ${SKILLS_DIR}/${this.skillName}/SKILL.md`);

      // Open the created file in the editor
      const filePath = `${SKILLS_DIR}/${this.skillName}/SKILL.md`;
      this.app.workspace.openLinkText(filePath, "", true);

      this.close();
    } catch (error: any) {
      new Notice(`Failed to create skill: ${error.message}`);
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
