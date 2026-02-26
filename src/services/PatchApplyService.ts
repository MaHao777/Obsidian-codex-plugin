import { App, Notice, normalizePath } from "obsidian";
import { PatchProposal } from "../types";
import { formatBackupSuffix } from "../utils";
import { WritePreviewModal } from "../ui/WritePreviewModal";

interface DiffHunk {
  oldStart: number;
  lines: string[];
}

export interface ApplyProposalOptions {
  requireConfirm: boolean;
}

export interface ApplyProposalResult {
  applied: boolean;
  targetPath: string;
  backupPath?: string;
  error?: string;
}

export class PatchApplyService {
  constructor(private readonly app: App) {}

  extractProposal(responseText: string, currentFilePath?: string): PatchProposal | null {
    const blockMatch = /```(?:diff|patch)\s*([\s\S]*?)```/i.exec(responseText);
    if (!blockMatch?.[1]) {
      return null;
    }

    const diffText = blockMatch[1].trim();
    if (!diffText) {
      return null;
    }

    const targetFromDiff = this.parseTargetPathFromDiff(diffText);
    const targetPath = normalizePath(targetFromDiff ?? currentFilePath ?? "");
    if (!targetPath) {
      return null;
    }

    const summary = this.extractSummary(responseText, blockMatch.index ?? 0);
    return {
      targetPath,
      diffText,
      summary
    };
  }

  async applyProposal(
    proposal: PatchProposal,
    options: ApplyProposalOptions
  ): Promise<ApplyProposalResult> {
    const targetPath = normalizePath(proposal.targetPath);
    try {
      const exists = await this.app.vault.adapter.exists(targetPath);
      if (!exists) {
        throw new Error(`Target file does not exist: ${targetPath}`);
      }

      const original = await this.app.vault.adapter.read(targetPath);
      const next = this.applyUnifiedDiff(original, proposal.diffText);

      if (options.requireConfirm) {
        const modal = new WritePreviewModal(this.app, proposal);
        const confirmed = await modal.waitForDecision();
        if (!confirmed) {
          return { applied: false, targetPath };
        }
      }

      const backupPath = `${targetPath}.bak.${formatBackupSuffix()}`;
      await this.app.vault.adapter.write(backupPath, original);
      await this.app.vault.adapter.write(targetPath, next);
      new Notice(`Codex patch applied: ${targetPath}`);

      return {
        applied: true,
        targetPath,
        backupPath
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(`Apply patch failed: ${message}`);
      return {
        applied: false,
        targetPath,
        error: message
      };
    }
  }

  private extractSummary(fullText: string, codeBlockOffset: number): string {
    const before = fullText.slice(0, codeBlockOffset).trim();
    if (!before) {
      return "Patch proposed by Codex.";
    }
    const lines = before.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines.at(-1) ?? "Patch proposed by Codex.";
  }

  private parseTargetPathFromDiff(diffText: string): string | null {
    const plusLine = diffText.split(/\r?\n/).find((line) => line.startsWith("+++ "));
    if (!plusLine) return null;
    const raw = plusLine.replace(/^\+\+\+\s+/, "").trim().split(/\s+/)[0];
    if (!raw || raw === "/dev/null") return null;

    let path = raw;
    if (path.startsWith("a/") || path.startsWith("b/")) {
      path = path.slice(2);
    }
    return path;
  }

  private applyUnifiedDiff(original: string, diffText: string): string {
    const newline = original.includes("\r\n") ? "\r\n" : "\n";
    const normalizedOriginal = original.replace(/\r\n/g, "\n");
    const hadTrailingNewline = normalizedOriginal.endsWith("\n");
    const baseContent = hadTrailingNewline ? normalizedOriginal.slice(0, -1) : normalizedOriginal;
    const originalLines = baseContent.length > 0 ? baseContent.split("\n") : [];

    const hunks = this.parseHunks(diffText);
    if (hunks.length === 0) {
      throw new Error("No unified diff hunks found.");
    }

    const output: string[] = [];
    let cursor = 0;

    for (const hunk of hunks) {
      const targetIndex = Math.max(0, hunk.oldStart - 1);
      while (cursor < targetIndex && cursor < originalLines.length) {
        output.push(originalLines[cursor]);
        cursor += 1;
      }

      for (const entry of hunk.lines) {
        if (entry === "\\ No newline at end of file") {
          continue;
        }

        const marker = entry[0];
        const text = entry.slice(1);

        if (marker === " ") {
          const current = originalLines[cursor];
          if (current !== text) {
            throw new Error("Patch context mismatch on unchanged line.");
          }
          output.push(current);
          cursor += 1;
          continue;
        }

        if (marker === "-") {
          const current = originalLines[cursor];
          if (current !== text) {
            throw new Error("Patch context mismatch on removed line.");
          }
          cursor += 1;
          continue;
        }

        if (marker === "+") {
          output.push(text);
          continue;
        }
      }
    }

    while (cursor < originalLines.length) {
      output.push(originalLines[cursor]);
      cursor += 1;
    }

    let rebuilt = output.join("\n");
    if (hadTrailingNewline) {
      rebuilt += "\n";
    }
    if (newline === "\r\n") {
      rebuilt = rebuilt.replace(/\n/g, "\r\n");
    }
    return rebuilt;
  }

  private parseHunks(diffText: string): DiffHunk[] {
    const lines = diffText.replace(/\r\n/g, "\n").split("\n");
    const hunks: DiffHunk[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const header = /^@@\s+\-(\d+)(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/.exec(line);
      if (!header) {
        i += 1;
        continue;
      }

      const oldStart = Number(header[1]);
      i += 1;
      const hunkLines: string[] = [];

      while (i < lines.length) {
        const current = lines[i];
        if (current.startsWith("@@ ")) break;
        if (
          current.startsWith(" ") ||
          current.startsWith("+") ||
          current.startsWith("-") ||
          current === "\\ No newline at end of file"
        ) {
          hunkLines.push(current);
        }
        i += 1;
      }

      hunks.push({ oldStart, lines: hunkLines });
    }

    return hunks;
  }
}
