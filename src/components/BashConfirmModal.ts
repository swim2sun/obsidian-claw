/**
 * BashConfirmModal — Obsidian modal for confirming bash command execution.
 *
 * Shows the command to be executed and allows the user to approve or deny.
 * Uses Obsidian's native Modal API (not React) for better integration.
 */

import { App, Modal, Setting } from "obsidian";

export class BashConfirmModal extends Modal {
  private command: string;
  private onResult: (approved: boolean) => void;
  private resolved = false;

  constructor(app: App, command: string, onResult: (approved: boolean) => void) {
    super(app);
    this.command = command;
    this.onResult = onResult;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();

    // Title
    contentEl.createEl("h3", {
      text: "Bash Command Confirmation",
      cls: "claw-confirm-title",
    });

    // Description
    contentEl.createEl("p", {
      text: "Claw wants to execute the following command:",
      cls: "claw-confirm-description",
    });

    // Command display
    const codeBlock = contentEl.createEl("pre", {
      cls: "claw-confirm-command",
    });
    codeBlock.createEl("code", {
      text: this.command,
    });

    // Warning
    contentEl.createEl("p", {
      text: "⚠️ Make sure you trust this command before approving.",
      cls: "claw-confirm-warning",
    });

    // Buttons
    new Setting(contentEl)
      .addButton((btn) => {
        btn
          .setButtonText("Deny")
          .onClick(() => {
            this.resolve(false);
          });
      })
      .addButton((btn) => {
        btn
          .setButtonText("Approve")
          .setCta()
          .onClick(() => {
            this.resolve(true);
          });
      });
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();

    // If modal is closed without explicit choice, treat as deny
    if (!this.resolved) {
      this.resolve(false);
    }
  }

  private resolve(approved: boolean) {
    if (this.resolved) return;
    this.resolved = true;
    this.onResult(approved);
    this.close();
  }
}

/**
 * Show a bash confirmation modal and return a promise.
 */
export function showBashConfirmation(app: App, command: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const modal = new BashConfirmModal(app, command, resolve);
    modal.open();
  });
}
