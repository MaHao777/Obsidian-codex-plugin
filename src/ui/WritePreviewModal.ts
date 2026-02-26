import { App, Modal } from "obsidian";
import { PatchProposal } from "../types";

export class WritePreviewModal extends Modal {
  private settled = false;
  private resolver: ((apply: boolean) => void) | null = null;

  constructor(
    app: App,
    private readonly proposal: PatchProposal
  ) {
    super(app);
    this.setTitle("Apply Codex Changes");
  }

  waitForDecision(): Promise<boolean> {
    return new Promise((resolve) => {
      this.resolver = resolve;
      this.open();
    });
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createDiv({
      cls: "codex-modal-meta",
      text: `Target: ${this.proposal.targetPath}`
    });
    contentEl.createDiv({
      cls: "codex-modal-meta",
      text: this.proposal.summary || "Diff extracted from assistant response."
    });
    contentEl.createEl("pre", {
      cls: "codex-modal-diff",
      text: this.proposal.diffText
    });

    const buttonWrap = contentEl.createDiv({ cls: "codex-modal-buttons" });
    const cancelBtn = buttonWrap.createEl("button", { text: "Cancel" });
    const applyBtn = buttonWrap.createEl("button", { text: "Apply" });
    applyBtn.addClass("mod-cta");

    cancelBtn.onclick = () => this.resolveAndClose(false);
    applyBtn.onclick = () => this.resolveAndClose(true);
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) {
      this.settled = true;
      this.resolver?.(false);
    }
  }

  private resolveAndClose(apply: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.resolver?.(apply);
    this.close();
  }
}
