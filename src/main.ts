import { Plugin, WorkspaceLeaf } from "obsidian";
import { CHAT_VIEWTYPE } from "@/constants";
import { PiAgentView } from "@/components/PiAgentView";
import { PiAgentSettingTab } from "@/settings/SettingsTab";
import { DEFAULT_SETTINGS, type PiAgentSettings } from "@/types";

export default class PiAgentPlugin extends Plugin {
  settings: PiAgentSettings = DEFAULT_SETTINGS;

  async onload() {
    // Load settings
    await this.loadSettings();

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

    // Open chat view on startup (right sidebar)
    this.app.workspace.onLayoutReady(() => {
      this.activateView();
    });
  }

  async onunload() {
    // Clean up views
    this.app.workspace.detachLeavesOfType(CHAT_VIEWTYPE);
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
