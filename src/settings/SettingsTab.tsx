import { App, Notice, Platform, PluginSettingTab, Setting } from "obsidian";
import type ClawPlugin from "@/main";
import { loginAntigravity } from "@/services/AntigravityOAuth";
import { PROVIDER_MODELS, DEFAULT_MODELS } from "@/constants";
import { createSkillTemplate, SKILLS_DIR } from "@/skills/SkillsLoader";

export class ClawSettingTab extends PluginSettingTab {
  plugin: ClawPlugin;
  private isLoggingIn = false;

  constructor(app: App, plugin: ClawPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    // Title
    containerEl.createEl("h1", { text: "Claw Settings" });

    // --- LLM Provider Section ---
    containerEl.createEl("h2", { text: "LLM Provider" });

    new Setting(containerEl)
      .setName("Provider")
      .setDesc("Select your LLM provider")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("antigravity", "Antigravity (Free — Gemini, Claude, GPT)")
          .addOption("anthropic", "Anthropic (Claude)")
          .addOption("openai", "OpenAI (GPT)")
          .setValue(this.plugin.settings.provider)
          .onChange(async (value: string) => {
            this.plugin.settings.provider = value;
            // Set sensible default model when switching providers
            this.plugin.settings.modelId = DEFAULT_MODELS[value] || "";
            await this.plugin.saveSettings();
            this.display(); // Refresh to show provider-specific settings
          })
      );

    // --- Provider-specific settings ---
    const provider = this.plugin.settings.provider;

    if (provider === "antigravity") {
      this.displayAntigravitySettings(containerEl);
    } else {
      // API Key providers (Anthropic, OpenAI)
      this.displayApiKeySettings(containerEl);
    }

    // Model dropdown (shown for all providers)
    const models = PROVIDER_MODELS[provider] || [];
    const currentModelId = this.plugin.settings.modelId;
    const isCustomModel = models.length > 0 && !models.some((m) => m.id === currentModelId);

    const modelSetting = new Setting(containerEl)
      .setName("Model")
      .setDesc("Select a model or enter a custom model ID");

    if (models.length > 0) {
      modelSetting.addDropdown((dropdown) => {
        for (const m of models) {
          dropdown.addOption(m.id, m.name);
        }
        // If current model is custom (not in the list), add it
        if (isCustomModel && currentModelId) {
          dropdown.addOption(currentModelId, `${currentModelId} (custom)`);
        }
        dropdown
          .setValue(currentModelId)
          .onChange(async (value: string) => {
            this.plugin.settings.modelId = value;
            await this.plugin.saveSettings();
          });
      });
    }

    // Also allow typing a custom model ID
    modelSetting.addText((text) =>
      text
        .setPlaceholder("Custom model ID...")
        .setValue(isCustomModel ? currentModelId : "")
        .onChange(async (value: string) => {
          if (value.trim()) {
            this.plugin.settings.modelId = value.trim();
            await this.plugin.saveSettings();
          }
        })
    );

    // --- Agent Settings Section ---
    containerEl.createEl("h2", { text: "Agent Settings" });

    new Setting(containerEl)
      .setName("System Prompt")
      .setDesc("Custom system prompt (leave empty for default). Use {{cwd}} for vault path.")
      .addTextArea((text) =>
        text
          .setPlaceholder("Leave empty for default system prompt...")
          .setValue(this.plugin.settings.systemPrompt)
          .onChange(async (value: string) => {
            this.plugin.settings.systemPrompt = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Auto-include Active Note")
      .setDesc(
        "Automatically include the content of the currently open note as context when sending messages. " +
        "Won't duplicate if you already use @ or @active."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoIncludeActiveNote)
          .onChange(async (value: boolean) => {
            this.plugin.settings.autoIncludeActiveNote = value;
            await this.plugin.saveSettings();
          })
      );

    // --- Bash Settings Section ---
    containerEl.createEl("h2", { text: "Bash / Shell (Desktop Only)" });

    new Setting(containerEl)
      .setName("Enable Bash")
      .setDesc("Allow the agent to execute shell commands (desktop only)")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.enableBash).onChange(async (value: boolean) => {
          this.plugin.settings.enableBash = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Command Confirmation")
      .setDesc(
        "Off = never confirm. " +
        "Smart = only confirm dangerous commands (rm, sudo, etc.), auto-approve safe ones (ls, cat, git status...). " +
        "Always = confirm every command."
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("off", "Off — never confirm")
          .addOption("smart", "Smart — dangerous only")
          .addOption("always", "Always — every command")
          .setValue(
            // Migration: convert old boolean values to new mode
            typeof this.plugin.settings.bashConfirmation === "boolean"
              ? (this.plugin.settings.bashConfirmation ? "always" : "off")
              : this.plugin.settings.bashConfirmation
          )
          .onChange(async (value: string) => {
            this.plugin.settings.bashConfirmation = value as "off" | "smart" | "always";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Bash Timeout (ms)")
      .setDesc("Maximum time for a bash command to run (in milliseconds)")
      .addText((text) =>
        text
          .setPlaceholder("30000")
          .setValue(String(this.plugin.settings.bashTimeout))
          .onChange(async (value: string) => {
            const num = parseInt(value, 10);
            if (!isNaN(num) && num > 0) {
              this.plugin.settings.bashTimeout = num;
              await this.plugin.saveSettings();
            }
          })
      );

    new Setting(containerEl)
      .setName("Command Blacklist")
      .setDesc("Blocked command patterns (one per line)")
      .addTextArea((text) =>
        text
          .setPlaceholder("rm -rf /\nsudo rm\nmkfs")
          .setValue(this.plugin.settings.bashBlacklist.join("\n"))
          .onChange(async (value: string) => {
            this.plugin.settings.bashBlacklist = value
              .split("\n")
              .map((s: string) => s.trim())
              .filter((s: string) => s.length > 0);
            await this.plugin.saveSettings();
          })
      );

    // --- Edit Confirmation ---
    containerEl.createEl("h2", { text: "Edit Confirmation" });

    new Setting(containerEl)
      .setName("Auto-accept Edits")
      .setDesc(
        "When enabled, file edits from the agent are applied immediately without preview. " +
        "When disabled, a diff preview modal is shown for each edit, allowing you to Accept or Reject."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoAcceptEdits)
          .onChange(async (value: boolean) => {
            this.plugin.settings.autoAcceptEdits = value;
            await this.plugin.saveSettings();
          })
      );

    // --- Tool Settings Section ---
    containerEl.createEl("h2", { text: "Tools" });

    const toolOptions = [
      { id: "read", name: "Read", desc: "Read files" },
      { id: "write", name: "Write", desc: "Create or overwrite files" },
      { id: "edit", name: "Edit", desc: "Edit files with search/replace" },
      { id: "bash", name: "Bash", desc: "Execute shell commands (desktop only)" },
      { id: "vault_search", name: "Vault Search", desc: "Search notes by content, title, or tags" },
      { id: "vault_info", name: "Vault Info", desc: "Tags, links/backlinks, structure, recent notes" },
    ];

    for (const tool of toolOptions) {
      new Setting(containerEl)
        .setName(tool.name)
        .setDesc(tool.desc)
        .addToggle((toggle) =>
          toggle
            .setValue(this.plugin.settings.enabledTools.includes(tool.id))
            .onChange(async (value: boolean) => {
              if (value) {
                if (!this.plugin.settings.enabledTools.includes(tool.id)) {
                  this.plugin.settings.enabledTools.push(tool.id);
                }
              } else {
                this.plugin.settings.enabledTools = this.plugin.settings.enabledTools.filter(
                  (id: string) => id !== tool.id
                );
              }
              await this.plugin.saveSettings();
            })
        );
    }

    // --- Skills Section ---
    this.displaySkillsSettings(containerEl);
  }

  // ─── Skills Settings ─────────────────────────────────────────────────

  private displaySkillsSettings(containerEl: HTMLElement): void {
    containerEl.createEl("h2", { text: "Skills" });

    const skills = this.plugin.skills;
    const diagnostics = this.plugin.skillDiagnostics;

    // Info text
    const infoEl = containerEl.createEl("p", {
      cls: "setting-item-description",
    });
    infoEl.style.marginBottom = "12px";
    infoEl.innerHTML =
      `Skills are Markdown files in <code>${SKILLS_DIR}/</code> that provide specialized instructions for tasks. ` +
      `The agent sees skill descriptions in its system prompt and can read the full skill file when relevant. ` +
      `You can also invoke a skill directly by typing <code>/skill:name</code> in the chat.`;

    if (skills.length === 0) {
      // No skills — show empty state + create button
      new Setting(containerEl)
        .setName("No skills loaded")
        .setDesc(
          `Create a .claw/skills/ directory in your vault and add Markdown files with YAML frontmatter (name, description).`
        )
        .addButton((button) =>
          button
            .setButtonText("Create Example Skill")
            .setCta()
            .onClick(async () => {
              await this.createExampleSkill();
            })
        )
        .addButton((button) =>
          button
            .setButtonText("Install from GitHub")
            .onClick(() => {
              (this.app as any).commands.executeCommandById("claw:install-skill");
            })
        );
    } else {
      // List loaded skills with enable/disable toggle
      for (const skill of skills) {
        const isDisabled = this.plugin.settings.disabledSkills.includes(skill.name);

        new Setting(containerEl)
          .setName(skill.name)
          .setDesc(
            `${skill.description}\n` +
            `File: ${skill.filePath}`
          )
          .addToggle((toggle) =>
            toggle
              .setValue(!isDisabled)
              .setTooltip(isDisabled ? "Enable skill" : "Disable skill")
              .onChange(async (enabled: boolean) => {
                if (enabled) {
                  this.plugin.settings.disabledSkills =
                    this.plugin.settings.disabledSkills.filter(
                      (n: string) => n !== skill.name
                    );
                } else {
                  if (!this.plugin.settings.disabledSkills.includes(skill.name)) {
                    this.plugin.settings.disabledSkills.push(skill.name);
                  }
                }
                await this.plugin.saveSettings();
                this.plugin.reloadSkills();
                this.display();
              })
          );
      }

      // Skill action buttons
      new Setting(containerEl)
        .addButton((button) =>
          button
            .setButtonText("Create New Skill")
            .onClick(async () => {
              await this.createExampleSkill();
            })
        )
        .addButton((button) =>
          button
            .setButtonText("Install from GitHub")
            .onClick(() => {
              // Trigger the install-skill command (opens InstallSkillModal)
              (this.app as any).commands.executeCommandById("claw:install-skill");
            })
        )
        .addButton((button) =>
          button
            .setButtonText("Reload Skills")
            .onClick(() => {
              this.plugin.reloadSkills();
              this.display();
              new Notice(
                `Loaded ${this.plugin.skills.length} skill(s).`
              );
            })
        );
    }

    // Show diagnostics/warnings
    if (diagnostics.length > 0) {
      const warningsEl = containerEl.createEl("div");
      warningsEl.style.marginTop = "8px";
      warningsEl.style.padding = "8px 12px";
      warningsEl.style.borderRadius = "4px";
      warningsEl.style.backgroundColor = "var(--background-modifier-error)";
      warningsEl.style.fontSize = "var(--font-smallest)";

      warningsEl.createEl("strong", { text: "Skill Warnings:" });
      const list = warningsEl.createEl("ul");
      list.style.margin = "4px 0 0 0";
      list.style.paddingLeft = "16px";

      for (const d of diagnostics) {
        list.createEl("li", {
          text: `${d.path}: ${d.message}`,
        });
      }
    }
  }

  private async createExampleSkill(): Promise<void> {
    const vaultPath = (this.app.vault.adapter as any).basePath || "";
    if (!vaultPath) {
      new Notice("Cannot determine vault path.");
      return;
    }

    const path = require("node:path") as typeof import("node:path");
    const name = "example-skill";
    const skillDir = path.join(vaultPath, SKILLS_DIR, name);

    try {
      createSkillTemplate(
        skillDir,
        name,
        "An example skill. Edit this description to match your use case."
      );
      this.plugin.reloadSkills();
      this.display();
      new Notice(`Created skill "${name}" at ${SKILLS_DIR}/${name}/SKILL.md`);
    } catch (error: any) {
      console.error("[Claw] Failed to create skill:", error);
      new Notice(`Failed to create skill: ${error.message}`);
    }
  }

  // ─── Antigravity Settings ────────────────────────────────────────────

  private displayAntigravitySettings(containerEl: HTMLElement): void {
    const credentials = this.plugin.settings.antigravityCredentials;

    if (credentials) {
      // Logged in — show account info + logout
      const accountInfo = new Setting(containerEl)
        .setName("Antigravity Account")
        .setDesc(
          `Logged in as: ${credentials.email || "unknown"}\n` +
          `Project: ${credentials.projectId}`
        );

      // Status indicator
      const isExpired = Date.now() >= credentials.expiresAt;
      const statusText = isExpired ? "Token expired (will auto-refresh)" : "Active";
      const statusEl = accountInfo.descEl.createEl("div", {
        text: `Status: ${statusText}`,
        cls: isExpired ? "mod-warning" : "",
      });
      statusEl.style.marginTop = "4px";
      statusEl.style.fontSize = "var(--font-smallest)";
      statusEl.style.color = isExpired
        ? "var(--text-warning)"
        : "var(--text-success)";

      accountInfo.addButton((button) =>
        button
          .setButtonText("Logout")
          .setWarning()
          .onClick(async () => {
            this.plugin.settings.antigravityCredentials = null;
            await this.plugin.saveSettings();
            new Notice("Logged out from Antigravity.");
            this.display();
          })
      );
    } else {
      // Not logged in — show login button
      const loginSetting = new Setting(containerEl)
        .setName("Antigravity Authentication")
        .setDesc(
          "Antigravity provides free access to Gemini, Claude, and GPT models via Google Cloud. " +
          "Click Login to authenticate with your Google account."
        );

      if (Platform.isMobile) {
        loginSetting.setDesc(
          "Antigravity OAuth requires desktop Obsidian (needs a local server for the callback). " +
          "Please log in on desktop first, then sync your vault."
        );
      } else {
        loginSetting.addButton((button) => {
          button
            .setButtonText(this.isLoggingIn ? "Authenticating..." : "Login with Google")
            .setCta()
            .setDisabled(this.isLoggingIn)
            .onClick(async () => {
              await this.handleAntigravityLogin();
            });
        });
      }
    }
  }

  private async handleAntigravityLogin(): Promise<void> {
    if (this.isLoggingIn) return;

    this.isLoggingIn = true;
    this.display(); // Refresh to show loading state

    try {
      const credentials = await loginAntigravity({
        onProgress: (message: string) => {
          console.log(`[Claw] Antigravity: ${message}`);
        },
      });

      this.plugin.settings.antigravityCredentials = credentials;
      await this.plugin.saveSettings();

      new Notice(`Antigravity: Logged in as ${credentials.email || "unknown"}`);
    } catch (error: any) {
      console.error("[Claw] Antigravity login failed:", error);
      new Notice(`Antigravity login failed: ${error.message}`);
    } finally {
      this.isLoggingIn = false;
      this.display(); // Refresh to show result
    }
  }

  // ─── API Key Settings (Anthropic / OpenAI) ───────────────────────────

  private displayApiKeySettings(containerEl: HTMLElement): void {
    new Setting(containerEl)
      .setName("API Key")
      .setDesc("Your API key for the selected provider")
      .addText((text) => {
        text
          .setPlaceholder("sk-...")
          .setValue(this.plugin.settings.apiKey)
          .onChange(async (value: string) => {
            this.plugin.settings.apiKey = value;
            await this.plugin.saveSettings();
          });
        text.inputEl.type = "password";
      });
  }
}
