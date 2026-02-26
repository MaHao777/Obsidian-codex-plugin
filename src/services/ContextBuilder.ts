import { App, MarkdownView, TFile } from "obsidian";
import { PromptContext } from "../types";
import { truncate } from "../utils";

interface BuildContextOptions {
  includeSelection: boolean;
  maxDocumentChars?: number;
}

export class ContextBuilder {
  constructor(private readonly app: App) {}

  buildFromActiveEditor(options: BuildContextOptions): PromptContext {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return {};

    const file = view.file;
    const editor = view.editor;
    const doc = editor.getValue();
    const selection = options.includeSelection ? editor.getSelection().trim() : "";
    const maxChars = options.maxDocumentChars ?? 12000;
    const docSlice = truncate(doc, maxChars);

    return {
      filePath: file?.path,
      selection: selection.length > 0 ? selection : undefined,
      documentText: docSlice
    };
  }

  getActiveMarkdownFile(): TFile | null {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return view?.file ?? null;
  }

  formatContextBlock(context: PromptContext): string {
    const sections: string[] = [];
    if (context.filePath) {
      sections.push(`Current file: ${context.filePath}`);
    }
    if (context.selection) {
      sections.push("Selected text:\n" + context.selection);
    }
    if (context.documentText) {
      sections.push("Current document content:\n" + context.documentText);
    }
    return sections.join("\n\n");
  }
}
