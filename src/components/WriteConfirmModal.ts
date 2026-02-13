/**
 * WriteConfirmModal — Obsidian modal for previewing file writes before applying.
 *
 * Shows the file path and content preview, allowing Accept or Reject.
 */

import { App, Modal, Setting } from "obsidian";

export interface WriteConfirmInfo {
  filePath: string;
  content: string;
  /** Whether the file already exists (overwrite) */
  isOverwrite: boolean;
}

export class WriteConfirmModal extends Modal {
  private info: WriteConfirmInfo;
  private onResult: (approved: boolean) => void;
  private resolved = false;

  constructor(
    app: App,
    info: WriteConfirmInfo,
    onResult: (approved: boolean) => void
  ) {
    super(app);
    this.info = info;
    this.onResult = onResult;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("claw-edit-confirm-modal");

    // Title
    contentEl.createEl("h3", {
      text: this.info.isOverwrite
        ? "Overwrite File Confirmation"
        : "Create File Confirmation",
      cls: "claw-confirm-title",
    });

    // File path
    const pathEl = contentEl.createEl("div", {
      cls: "claw-confirm-description",
    });
    pathEl.createEl("span", {
      text: this.info.isOverwrite ? "Overwriting: " : "Creating: ",
    });
    pathEl.createEl("code", { text: this.info.filePath });

    // Content preview
    const previewContainer = contentEl.createEl("div", {
      cls: "claw-edit-confirm-diff",
    });

    const preview = this.info.content.length > 3000
      ? this.info.content.slice(0, 3000) + "\n\n... (truncated, " + this.info.content.length + " chars total)"
      : this.info.content;

    const pre = previewContainer.createEl("pre", {
      cls: "claw-tool-call-output",
    });
    pre.textContent = preview;

    // Size info
    const sizeStr = this.info.content.length < 1024
      ? `${this.info.content.length} bytes`
      : `${(this.info.content.length / 1024).toFixed(1)} KB`;
    contentEl.createEl("p", {
      text: `Size: ${sizeStr}. ${this.info.isOverwrite ? "This will overwrite the existing file." : "This will create a new file."}`,
      cls: "claw-confirm-description",
    });

    // Buttons
    new Setting(contentEl)
      .addButton((btn) => {
        btn.setButtonText("Reject").onClick(() => {
          this.resolve(false);
        });
      })
      .addButton((btn) => {
        btn
          .setButtonText("Accept")
          .setCta()
          .onClick(() => {
            this.resolve(true);
          });
      });
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();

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
 * Show a write confirmation modal and return a promise.
 */
export function showWriteConfirmation(
  app: App,
  info: WriteConfirmInfo
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const modal = new WriteConfirmModal(app, info, resolve);
    modal.open();
  });
}
