/**
 * EditConfirmModal — Obsidian modal for previewing edit diffs before applying.
 *
 * Shows a colored diff and allows the user to Accept or Reject the edit.
 * Uses Obsidian's native Modal API (not React) for better integration.
 */

import { App, Modal, Setting } from "obsidian";

export interface EditConfirmInfo {
  filePath: string;
  diff: string;
  oldText: string;
  newText: string;
}

export class EditConfirmModal extends Modal {
  private info: EditConfirmInfo;
  private onResult: (approved: boolean) => void;
  private resolved = false;

  constructor(
    app: App,
    info: EditConfirmInfo,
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
      text: "Edit File Confirmation",
      cls: "claw-confirm-title",
    });

    // File path
    const pathEl = contentEl.createEl("div", {
      cls: "claw-confirm-description",
    });
    pathEl.createEl("span", { text: "File: " });
    pathEl.createEl("code", { text: this.info.filePath });

    // Diff display
    const diffContainer = contentEl.createEl("div", {
      cls: "claw-edit-confirm-diff",
    });

    const diffPre = diffContainer.createEl("pre", {
      cls: "claw-tool-call-output claw-tool-call-diff",
    });

    // Render diff lines with coloring
    const lines = this.info.diff.split("\n");
    for (const line of lines) {
      const span = document.createElement("span");
      if (line.startsWith("---") || line.startsWith("+++")) {
        span.className = "claw-diff-header";
      } else if (line.startsWith("@@")) {
        span.className = "claw-diff-hunk";
      } else if (line.startsWith("-")) {
        span.className = "claw-diff-removed";
      } else if (line.startsWith("+")) {
        span.className = "claw-diff-added";
      }
      span.textContent = line;
      diffPre.appendChild(span);
      diffPre.appendChild(document.createTextNode("\n"));
    }

    // Info text
    contentEl.createEl("p", {
      text: "Review the changes above. Accept to apply, Reject to skip this edit.",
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

    // If modal is closed without explicit choice, treat as reject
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
 * Show an edit confirmation modal and return a promise.
 */
export function showEditConfirmation(
  app: App,
  info: EditConfirmInfo
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const modal = new EditConfirmModal(app, info, resolve);
    modal.open();
  });
}
