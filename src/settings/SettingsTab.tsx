import { App, Notice, Platform, PluginSettingTab, Setting } from "obsidian";
import type PiAgentPlugin from "@/main";
import { loginAntigravity } from "@/services/AntigravityOAuth";
import { PROVIDER_MODELS, DEFAULT_MODELS } from "@/constants";

export class PiAgentSettingTab extends PluginSettingTab {
  plugin: PiAgentPlugin;
  private isLoggingIn = false;

  constructor(app: App, plugin: PiAgentPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    // Title
    containerEl.createEl("h1", { text: "Pi Agent Settings" });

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
        "Off = never confirm (pi style). " +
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

    // --- Tool Settings Section ---
    containerEl.createEl("h2", { text: "Tools" });

    const toolOptions = [
      { id: "read", name: "Read", desc: "Read files" },
      { id: "write", name: "Write", desc: "Create or overwrite files" },
      { id: "edit", name: "Edit", desc: "Edit files with search/replace" },
      { id: "bash", name: "Bash", desc: "Execute shell commands (desktop only)" },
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
          console.log(`[Pi Agent] Antigravity: ${message}`);
        },
      });

      this.plugin.settings.antigravityCredentials = credentials;
      await this.plugin.saveSettings();

      new Notice(`Antigravity: Logged in as ${credentials.email || "unknown"}`);
    } catch (error: any) {
      console.error("[Pi Agent] Antigravity login failed:", error);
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
