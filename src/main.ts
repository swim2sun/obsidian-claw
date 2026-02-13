import { Editor, MarkdownView, Modal, Notice, Plugin, Setting, WorkspaceLeaf } from "obsidian";
import { CHAT_VIEWTYPE } from "@/constants";
import { ClawView } from "@/components/ClawView";
import { ClawSettingTab } from "@/settings/SettingsTab";
import { DEFAULT_SETTINGS, type ClawSettings } from "@/types";
import type { Skill, SkillDiagnostic } from "@/skills/types";
import { loadSkills, installDefaultSkills, createSkillTemplate, SKILLS_DIR } from "@/skills/SkillsLoader";
import { DatabaseService } from "@/services/DatabaseService";
import { NoteTracker } from "@/services/NoteTracker";
import { TaskTracker } from "@/services/TaskTracker";
import { TriggerService } from "@/triggers/TriggerService";

export default class ClawPlugin extends Plugin {
  settings: ClawSettings = DEFAULT_SETTINGS;

  /** Currently loaded skills */
  skills: Skill[] = [];
  /** Diagnostics from last skill load */
  skillDiagnostics: SkillDiagnostic[] = [];

  /** SQLite database for analytics and event tracking */
  db: DatabaseService | null = null;
  /** Note view tracker */
  noteTracker: NoteTracker | null = null;
  /** Task completion tracker */
  taskTracker: TaskTracker | null = null;
  /** Trigger/automation service */
  triggerService: TriggerService | null = null;

  async onload() {
    // Load settings
    await this.loadSettings();

    // Initialize SQLite database and trackers
    await this.initDatabase();

    // Install default skills on first run (creates .claw/skills/ with bundled skills)
    this.ensureDefaultSkills();

    // Load skills from vault
    this.reloadSkills();

    // Register the chat view
    this.registerView(CHAT_VIEWTYPE, (leaf: WorkspaceLeaf) => {
      return new ClawView(leaf, this);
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
        this.activateView().then(() => {
          setTimeout(() => {
            this.app.workspace.trigger("claw:new-chat");
          }, 200);
        });
      },
    });

    this.addCommand({
      id: "export-chat",
      name: "Export Chat as Note",
      callback: () => {
        this.app.workspace.trigger("claw:export-chat");
      },
    });

    this.addCommand({
      id: "focus-chat-input",
      name: "Focus Chat Input",
      callback: () => {
        this.activateView().then(() => {
          setTimeout(() => {
            this.app.workspace.trigger("claw:focus-input");
          }, 200);
        });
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
            : "No skills found. Create skills in .claw/skills/"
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
          new Notice("No skills loaded. Use 'Claw: Create New Skill' to add one.");
          return;
        }
        const lines = this.skills.map(
          (s) => `• ${s.name} — ${s.description}`
        );
        new Notice(lines.join("\n"), 8000);
      },
    });

    this.addCommand({
      id: "install-skill",
      name: "Install Skill from GitHub",
      callback: () => {
        new InstallSkillModal(this.app, this).open();
      },
    });

    // ── Send selection to agent ───────────────────────────────────────

    this.addCommand({
      id: "send-selection",
      name: "Send Selection to Claw",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        const selection = editor.getSelection();
        if (!selection || !selection.trim()) {
          new Notice("No text selected.");
          return;
        }

        // Ensure the chat view is open, then send the text
        this.activateView().then(() => {
          // Small delay to ensure the React component has mounted
          setTimeout(() => {
            this.app.workspace.trigger("claw:send-text", selection.trim());
          }, 200);
        });
      },
    });

    // ── Context menus ─────────────────────────────────────────────────

    // Editor right-click menu: "Insert into Claw" (when text selected)
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, view) => {
        const selection = editor.getSelection();
        if (selection && selection.trim()) {
          menu.addItem((item) => {
            item
              .setTitle("Insert into Claw")
              .setIcon("bot")
              .onClick(() => {
                // Insert selected text into the chat input (wrapped in code block)
                const insertText = "```\n" + selection.trim() + "\n```\n";
                this.activateView().then(() => {
                  setTimeout(() => {
                    this.app.workspace.trigger("claw:insert-text", insertText);
                  }, 200);
                });
              });
          });
        }
      })
    );

    // File explorer right-click menu: "Reference in Claw"
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file.path.endsWith(".md")) {
          menu.addItem((item) => {
            item
              .setTitle("Reference in Claw")
              .setIcon("bot")
              .onClick(async () => {
                const refText = `@[[${file.path.replace(/\.md$/, "")}]] `;
                this.activateView().then(() => {
                  setTimeout(() => {
                    this.app.workspace.trigger("claw:insert-text", refText);
                  }, 200);
                });
              });
          });
        }
      })
    );

    // ── Trigger commands ────────────────────────────────────────────────

    this.addCommand({
      id: "list-triggers",
      name: "List Triggers",
      callback: () => {
        const triggers = this.triggerService?.getStore().getAll() ?? [];
        if (triggers.length === 0) {
          new Notice("No triggers configured. Create one in Settings → Triggers.");
          return;
        }
        const lines = triggers.map(
          (t) => `${t.enabled ? "✅" : "⏸"} ${t.name} — ${t.event.type}`
        );
        new Notice(lines.join("\n"), 8000);
      },
    });

    this.addCommand({
      id: "run-trigger",
      name: "Run Trigger Now",
      callback: () => {
        const triggers = this.triggerService?.getStore().getAll() ?? [];
        if (triggers.length === 0) {
          new Notice("No triggers configured.");
          return;
        }
        new RunTriggerModal(this.app, this).open();
      },
    });

    // Register settings tab
    this.addSettingTab(new ClawSettingTab(this.app, this));

    // Watch for skill file changes (hot reload)
    this.registerSkillsFileWatcher();

    // Open chat view on startup (right sidebar)
    this.app.workspace.onLayoutReady(() => {
      this.activateView();

      // Initialize trigger service after layout is ready
      this.initTriggerService();
    });
  }

  async onunload() {
    // Stop trigger service
    this.triggerService?.stop();

    // Stop trackers
    this.noteTracker?.stop();
    this.taskTracker?.stop();

    // Close database (saves to disk)
    this.db?.close();

    // Clean up views
    this.app.workspace.detachLeavesOfType(CHAT_VIEWTYPE);
  }

  /**
   * Initialize the trigger/automation service.
   */
  private async initTriggerService(): Promise<void> {
    try {
      this.triggerService = new TriggerService(
        this.app,
        this.settings,
        this.db,
        this.skills,
        undefined, // Use default safety limits
        async (updatedCredentials) => {
          this.settings.antigravityCredentials = updatedCredentials;
          await this.saveSettings();
        }
      );
      await this.triggerService.start();
      console.log("[Claw] Trigger service started");
    } catch (err) {
      console.error("[Claw] Failed to initialize trigger service:", err);
    }
  }

  /**
   * Initialize SQLite database, NoteTracker, and TaskTracker.
   */
  private async initDatabase(): Promise<void> {
    try {
      this.db = new DatabaseService(this.app);
      await this.db.init();

      this.noteTracker = new NoteTracker(this.app, this.db);
      this.noteTracker.start();

      this.taskTracker = new TaskTracker(this.app, this.db);
      this.taskTracker.start();

      // Record plugin load event
      this.db.recordEvent("plugin-load");

      console.log("[Claw] Database and trackers initialized");
    } catch (err) {
      console.error("[Claw] Failed to initialize database:", err);
      new Notice("Claw: Failed to initialize analytics database. Tracking will be disabled.");
    }
  }

  /**
   * Install default skills if the .claw/skills/ directory doesn't exist yet.
   */
  private ensureDefaultSkills(): void {
    const vaultPath = this.getVaultPath();
    console.log(`[Claw] Vault path: "${vaultPath}"`);
    if (!vaultPath) {
      console.warn("[Claw] Could not determine vault path, skipping default skills");
      return;
    }

    try {
      const created = installDefaultSkills(vaultPath);
      if (created > 0) {
        console.log(
          `[Claw] Installed ${created} default skill(s) in ${SKILLS_DIR}/`
        );
      } else {
        console.log("[Claw] Default skills already installed or up to date");
      }
    } catch (error) {
      console.warn("[Claw] Failed to install default skills:", error);
    }
  }

  /**
   * Reload skills from the vault's .claw/skills/ directory.
   */
  reloadSkills(): void {
    const vaultPath = this.getVaultPath();
    if (!vaultPath) {
      console.warn("[Claw] Could not determine vault path, skipping skills reload");
      return;
    }

    const result = loadSkills(vaultPath, this.settings.disabledSkills);
    this.skills = result.skills;
    this.skillDiagnostics = result.diagnostics;

    console.log(
      `[Claw] Loaded ${this.skills.length} skill(s)${this.skills.length > 0 ? ": " + this.skills.map((s) => s.name).join(", ") : ""}`
    );

    if (this.skillDiagnostics.length > 0) {
      console.warn(
        "[Claw] Skill diagnostics:",
        this.skillDiagnostics
      );
    }

    // Notify listeners (e.g. Chat component) that skills have changed
    this.app.workspace.trigger("claw:skills-updated", this.skills);
  }

  /**
   * Get the vault's base path on disk.
   */
  private getVaultPath(): string {
    return (this.app.vault.adapter as any).basePath || "";
  }

  /**
   * Register file watchers for hot-reloading skills when .claw/skills/ changes.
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

    // Watch for file changes within .claw/skills/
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

  /** Open the Claw chat panel in the right sidebar */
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

    let needsSave = false;

    // Migrate old boolean bashConfirmation to new BashConfirmMode
    if (typeof this.settings.bashConfirmation === "boolean") {
      this.settings.bashConfirmation = (this.settings.bashConfirmation as unknown as boolean)
        ? "always"
        : "off";
      needsSave = true;
    }

    // Migrate: replace old vault_search/vault_info with unified vault tool
    const hasOldVaultTools = this.settings.enabledTools.includes("vault_search") || this.settings.enabledTools.includes("vault_info");
    if (hasOldVaultTools) {
      this.settings.enabledTools = this.settings.enabledTools.filter(
        (t) => t !== "vault_search" && t !== "vault_info"
      );
      if (!this.settings.enabledTools.includes("vault")) {
        this.settings.enabledTools.push("vault");
      }
      needsSave = true;
    }
    // Ensure vault tool exists for fresh installs
    if (!this.settings.enabledTools.includes("vault")) {
      this.settings.enabledTools.push("vault");
      needsSave = true;
    }

    if (needsSave) {
      await this.saveData(this.settings);
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

// ─── Create Skill Modal ──────────────────────────────────────────────────

class CreateSkillModal extends Modal {
  private plugin: ClawPlugin;
  private skillName = "";
  private skillDescription = "";

  constructor(app: import("obsidian").App, plugin: ClawPlugin) {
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

// ─── Install Skill Modal ─────────────────────────────────────────────────

/**
 * Supported URL formats:
 * - https://github.com/user/repo                         → clone whole repo, discover all skills
 * - https://github.com/user/repo/tree/branch/path/skill  → download specific skill dir
 * - Raw URL to SKILL.md                                   → download single file
 */
class InstallSkillModal extends Modal {
  private plugin: ClawPlugin;
  private url = "";
  private statusEl: HTMLElement | null = null;

  constructor(app: import("obsidian").App, plugin: ClawPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl("h2", { text: "Install Skill from GitHub" });

    const descEl = contentEl.createEl("div", { cls: "setting-item-description" });
    descEl.style.marginBottom = "12px";
    descEl.innerHTML = `
      <p>Paste a GitHub URL to install community skills. Supported formats:</p>
      <ul style="margin: 4px 0; padding-left: 20px; font-size: var(--font-smallest);">
        <li><code>https://github.com/user/repo</code> — clone repo, install all skills found</li>
        <li><code>https://github.com/user/repo/tree/main/skills/my-skill</code> — install specific skill</li>
      </ul>
      <p style="margin-top: 8px; color: var(--text-muted);">
        Skills from <a href="https://github.com/anthropics/anthropic-cookbook/tree/main/misc/prompt_caching" target="_blank">Anthropic</a>,
        <a href="https://github.com/anthropics/claude-code/tree/main/.claude/skills" target="_blank">Claude Code</a>,
        and other Agent Skills repos are compatible.
      </p>`;

    new Setting(contentEl)
      .setName("GitHub URL")
      .addText((text) =>
        text
          .setPlaceholder("https://github.com/user/repo")
          .onChange((value) => {
            this.url = value.trim();
          })
      );

    new Setting(contentEl)
      .addButton((btn) =>
        btn
          .setButtonText("Install")
          .setCta()
          .onClick(() => this.handleInstall())
      )
      .addButton((btn) =>
        btn.setButtonText("Cancel").onClick(() => this.close())
      );

    this.statusEl = contentEl.createEl("div", { cls: "claw-install-status" });
    this.statusEl.style.marginTop = "8px";
    this.statusEl.style.fontSize = "var(--font-smallest)";
    this.statusEl.style.color = "var(--text-muted)";
  }

  private setStatus(text: string, isError = false): void {
    if (this.statusEl) {
      this.statusEl.textContent = text;
      this.statusEl.style.color = isError ? "var(--text-error)" : "var(--text-muted)";
    }
  }

  private async handleInstall(): Promise<void> {
    if (!this.url) {
      new Notice("Please enter a GitHub URL.");
      return;
    }

    const vaultPath = (this.app.vault.adapter as any).basePath || "";
    if (!vaultPath) {
      new Notice("Cannot determine vault path.");
      return;
    }

    const parsed = parseGitHubUrl(this.url);
    if (!parsed) {
      this.setStatus("Invalid GitHub URL. Expected: https://github.com/user/repo[/tree/branch/path]", true);
      return;
    }

    const fs = require("node:fs") as typeof import("node:fs");
    const pathMod = require("node:path") as typeof import("node:path");
    const skillsDir = pathMod.join(vaultPath, SKILLS_DIR);

    try {
      if (parsed.subPath) {
        // Download a specific skill directory
        this.setStatus(`Downloading skill from ${parsed.owner}/${parsed.repo}/${parsed.subPath}...`);
        await this.downloadSkillDir(parsed, skillsDir, fs, pathMod);
      } else {
        // Clone the whole repo and discover skills
        this.setStatus(`Cloning ${parsed.owner}/${parsed.repo}...`);
        await this.cloneAndInstall(parsed, skillsDir, fs, pathMod);
      }

      this.plugin.reloadSkills();
      new Notice(`Skills installed! ${this.plugin.skills.length} skill(s) loaded.`);
      this.close();
    } catch (error: any) {
      console.error("[Claw] Skill install failed:", error);
      this.setStatus(`Install failed: ${error.message}`, true);
    }
  }

  /**
   * Download a specific skill directory from GitHub using the API.
   */
  private async downloadSkillDir(
    parsed: ParsedGitHubUrl,
    skillsDir: string,
    fs: typeof import("node:fs"),
    pathMod: typeof import("node:path")
  ): Promise<void> {
    const subPath = parsed.subPath!;
    const skillName = subPath.split("/").pop() || "unknown-skill";
    const targetDir = pathMod.join(skillsDir, skillName);

    // Use GitHub API to list directory contents
    const branch = parsed.branch || "main";
    const apiUrl = `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/contents/${subPath}?ref=${branch}`;

    const response = await fetch(apiUrl, {
      headers: { Accept: "application/vnd.github.v3+json" },
    });

    if (!response.ok) {
      // Maybe it's a single file, not a directory
      if (response.status === 404) {
        throw new Error(`Path not found: ${subPath}`);
      }
      throw new Error(`GitHub API error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();

    if (Array.isArray(data)) {
      // It's a directory
      fs.mkdirSync(targetDir, { recursive: true });
      for (const item of data) {
        if (item.type === "file" && item.download_url) {
          this.setStatus(`Downloading ${item.name}...`);
          const fileResp = await fetch(item.download_url);
          const content = await fileResp.text();
          fs.writeFileSync(pathMod.join(targetDir, item.name), content, "utf-8");
        }
      }
    } else if (data.type === "file" && data.download_url) {
      // Single file — wrap it in a skill directory
      fs.mkdirSync(targetDir, { recursive: true });
      const fileResp = await fetch(data.download_url);
      const content = await fileResp.text();
      const fileName = data.name || "SKILL.md";
      fs.writeFileSync(pathMod.join(targetDir, fileName), content, "utf-8");
    }

    this.setStatus(`Installed skill: ${skillName}`);
  }

  /**
   * Clone a repo to a temp directory, find skills, and copy them.
   */
  private async cloneAndInstall(
    parsed: ParsedGitHubUrl,
    skillsDir: string,
    fs: typeof import("node:fs"),
    pathMod: typeof import("node:path")
  ): Promise<void> {
    const { execSync } = require("node:child_process") as typeof import("node:child_process");
    const os = require("node:os") as typeof import("node:os");

    const tmpDir = pathMod.join(os.tmpdir(), `claw-skill-install-${Date.now()}`);
    const repoUrl = `https://github.com/${parsed.owner}/${parsed.repo}.git`;
    const branch = parsed.branch || "main";

    try {
      // Shallow clone (--depth 1 for speed)
      this.setStatus(`Cloning ${parsed.owner}/${parsed.repo} (shallow)...`);
      execSync(`git clone --depth 1 --branch "${branch}" "${repoUrl}" "${tmpDir}"`, {
        timeout: 30000,
        stdio: "pipe",
      });

      // Find all SKILL.md files and root .md files in skills-like directories
      this.setStatus("Discovering skills...");
      const found = this.discoverSkillsInDir(tmpDir, fs, pathMod);

      if (found.length === 0) {
        // No SKILL.md found — check if the repo root itself is a skill
        const rootMds = fs.readdirSync(tmpDir).filter(
          (f) => f.endsWith(".md") && !f.startsWith(".") && f !== "README.md" && f !== "LICENSE.md"
        );
        if (rootMds.length === 0) {
          throw new Error("No skills found in repository. Expected SKILL.md files or .md files with frontmatter.");
        }
        // Copy root .md files as individual skills
        for (const md of rootMds) {
          const src = pathMod.join(tmpDir, md);
          const name = md.replace(/\.md$/, "").toLowerCase().replace(/[^a-z0-9]/g, "-");
          const destDir = pathMod.join(skillsDir, name);
          fs.mkdirSync(destDir, { recursive: true });
          fs.copyFileSync(src, pathMod.join(destDir, "SKILL.md"));
        }
        this.setStatus(`Installed ${rootMds.length} skill(s) from root .md files`);
      } else {
        // Copy discovered skill directories
        let count = 0;
        for (const skillDir of found) {
          const skillName = pathMod.basename(skillDir);
          const destDir = pathMod.join(skillsDir, skillName);

          // Don't overwrite existing skills
          if (fs.existsSync(destDir)) {
            this.setStatus(`Skipping "${skillName}" (already exists)`);
            continue;
          }

          this.copyDirRecursive(skillDir, destDir, fs, pathMod);
          count++;
        }
        this.setStatus(`Installed ${count} skill(s)`);
      }
    } finally {
      // Clean up temp dir
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /**
   * Discover skill directories (containing SKILL.md) in a directory tree.
   */
  private discoverSkillsInDir(
    dir: string,
    fs: typeof import("node:fs"),
    pathMod: typeof import("node:path")
  ): string[] {
    const results: string[] = [];

    const walk = (currentDir: string) => {
      try {
        const entries = fs.readdirSync(currentDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
          const fullPath = pathMod.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            // Check if this directory has a SKILL.md
            if (fs.existsSync(pathMod.join(fullPath, "SKILL.md"))) {
              results.push(fullPath);
            } else {
              walk(fullPath);
            }
          }
        }
      } catch {
        // Skip unreadable dirs
      }
    };

    walk(dir);
    return results;
  }

  /**
   * Recursively copy a directory.
   */
  private copyDirRecursive(
    src: string,
    dest: string,
    fs: typeof import("node:fs"),
    pathMod: typeof import("node:path")
  ): void {
    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(src, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = pathMod.join(src, entry.name);
      const destPath = pathMod.join(dest, entry.name);
      if (entry.isDirectory()) {
        this.copyDirRecursive(srcPath, destPath, fs, pathMod);
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}


// ─── URL Parsing Helper ──────────────────────────────────────────────────

interface ParsedGitHubUrl {
  owner: string;
  repo: string;
  branch?: string;
  subPath?: string;
}

/**
 * Parse a GitHub URL into its components.
 *
 * Supports:
 * - https://github.com/owner/repo
 * - https://github.com/owner/repo/tree/branch
 * - https://github.com/owner/repo/tree/branch/path/to/skill
 */
function parseGitHubUrl(url: string): ParsedGitHubUrl | null {
  try {
    const u = new URL(url);
    if (u.hostname !== "github.com") return null;

    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;

    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/, "");

    if (parts.length === 2) {
      return { owner, repo };
    }

    // /tree/branch/...
    if (parts[2] === "tree" && parts.length >= 4) {
      const branch = parts[3];
      const subPath = parts.length > 4 ? parts.slice(4).join("/") : undefined;
      return { owner, repo, branch, subPath };
    }

    // /blob/branch/... (for direct file links)
    if (parts[2] === "blob" && parts.length >= 4) {
      const branch = parts[3];
      const subPath = parts.length > 4 ? parts.slice(4).join("/") : undefined;
      return { owner, repo, branch, subPath };
    }

    return { owner, repo };
  } catch {
    return null;
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// RunTriggerModal — pick a trigger to run manually
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

class RunTriggerModal extends Modal {
  private plugin: ClawPlugin;

  constructor(app: import("obsidian").App, plugin: ClawPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "Run Trigger" });

    const triggers = this.plugin.triggerService?.getStore().getAll() ?? [];

    if (triggers.length === 0) {
      contentEl.createEl("p", { text: "No triggers configured. Create one in Settings → Triggers." });
      return;
    }

    for (const trigger of triggers) {
      new Setting(contentEl)
        .setName(trigger.name)
        .setDesc(`${trigger.event.type} • ${trigger.enabled ? "Enabled" : "Disabled"} • Ran ${trigger.runCount} time(s)`)
        .addButton((btn) =>
          btn
            .setButtonText("Run Now")
            .setCta()
            .onClick(async () => {
              this.close();
              await this.plugin.triggerService?.runTriggerNow(trigger.id);
            })
        );
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
