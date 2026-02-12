import { ItemView, Platform, WorkspaceLeaf } from "obsidian";
import * as React from "react";
import { createRoot, Root } from "react-dom/client";
import { CHAT_VIEWTYPE, PLUGIN_NAME } from "@/constants";
import { Chat } from "@/components/Chat";
import type PiAgentPlugin from "@/main";

export class PiAgentView extends ItemView {
  private root: Root | null = null;
  private plugin: PiAgentPlugin;

  constructor(leaf: WorkspaceLeaf, plugin: PiAgentPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return CHAT_VIEWTYPE;
  }

  getIcon(): string {
    return "bot";
  }

  getTitle(): string {
    return PLUGIN_NAME;
  }

  getDisplayText(): string {
    return PLUGIN_NAME;
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("pi-agent-container");

    this.root = createRoot(container);
    this.root.render(
      <Chat
        plugin={this.plugin}
        app={this.app}
      />
    );
  }

  async onClose(): Promise<void> {
    if (this.root) {
      this.root.unmount();
      this.root = null;
    }
  }
}
