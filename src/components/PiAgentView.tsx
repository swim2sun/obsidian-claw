import { ItemView, Platform, WorkspaceLeaf } from "obsidian";
import * as React from "react";
import { createRoot, Root } from "react-dom/client";
import { CHAT_VIEWTYPE, PLUGIN_NAME } from "@/constants";
import { Chat } from "@/components/Chat";
import type PiAgentPlugin from "@/main";

export class PiAgentView extends ItemView {
  private root: Root | null = null;
  private plugin: PiAgentPlugin;
  private keyboardObserver: MutationObserver | null = null;
  private lastDrawerEl: HTMLElement | null = null;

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

    this.setupMobileKeyboardObserver();
  }

  async onClose(): Promise<void> {
    this.keyboardObserver?.disconnect();
    this.keyboardObserver = null;

    this.lastDrawerEl?.classList.remove("pi-agent-keyboard-open");
    this.lastDrawerEl = null;

    if (this.root) {
      this.root.unmount();
      this.root = null;
    }
  }

  /**
   * Observe --keyboard-height on <html> to toggle a class on the parent
   * .workspace-drawer when the soft keyboard is open on mobile.
   * CSS uses this class to hide drawer header elements so the chat can expand.
   *
   * Pattern from: obsidian-copilot/src/components/CopilotView.tsx
   */
  private setupMobileKeyboardObserver(): void {
    if (!Platform.isMobile) return;

    this.keyboardObserver?.disconnect();

    const syncKeyboardClass = () => {
      const drawer = this.containerEl.closest(
        ".workspace-drawer"
      ) as HTMLElement | null;

      // If view moved out of its previous drawer, clean up
      if (this.lastDrawerEl && this.lastDrawerEl !== drawer) {
        this.lastDrawerEl.classList.remove("pi-agent-keyboard-open");
      }
      this.lastDrawerEl = drawer;

      if (!drawer) return;

      const isActive = !!this.containerEl.closest(
        ".workspace-drawer-active-tab-content"
      );
      const kbHeight = parseFloat(
        document.documentElement.style.getPropertyValue("--keyboard-height") ||
          "0"
      );
      drawer.classList.toggle(
        "pi-agent-keyboard-open",
        isActive && kbHeight > 0
      );
    };

    this.keyboardObserver = new MutationObserver(syncKeyboardClass);
    this.keyboardObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style"],
    });

    // Sync initial state
    syncKeyboardClass();
  }
}
