import { App, TFile, normalizePath } from "obsidian";
import { ChatMessage, ChatSession, CodexRole } from "../types";
import { makeId, nowIso, sanitizeTitle, splitLines, toYearMonth, trimBom } from "../utils";

interface ParsedHeader {
  id: string;
  title: string;
  createdAt: string;
}

export class ConversationStore {
  constructor(
    private readonly app: App,
    private readonly getChatFolder: () => string
  ) {}

  async createSession(titleInput: string): Promise<ChatSession> {
    const createdAt = nowIso();
    const id = makeId("session");
    const title = sanitizeTitle(titleInput);
    const ym = toYearMonth(createdAt);
    const folderPath = normalizePath(`${this.getChatFolder()}/${ym}`);
    await this.ensureFolderPath(folderPath);

    const safeStamp = createdAt.replace(/[.:]/g, "-");
    const filePath = normalizePath(`${folderPath}/session-${safeStamp}-${id.slice(-6)}.md`);
    const initial = this.buildInitialContent(id, title, createdAt);

    await this.app.vault.create(filePath, initial);

    return {
      id,
      title,
      filePath,
      createdAt,
      messages: []
    };
  }

  async appendMessage(filePath: string, message: ChatMessage): Promise<void> {
    const normalized = normalizePath(filePath);
    const block = this.buildMessageBlock(message);
    await this.app.vault.adapter.append(normalized, block);
  }

  async loadSession(filePath: string): Promise<ChatSession> {
    const normalized = normalizePath(filePath);
    const file = this.app.vault.getAbstractFileByPath(normalized);
    if (!(file instanceof TFile)) {
      throw new Error(`Session file not found: ${normalized}`);
    }

    const raw = trimBom(await this.app.vault.cachedRead(file));
    const header = this.parseHeader(raw);
    const messages = this.parseMessages(raw);

    return {
      id: header.id,
      title: header.title,
      filePath: normalized,
      createdAt: header.createdAt,
      messages
    };
  }

  async ensureFolderPath(folderPath: string): Promise<void> {
    const normalized = normalizePath(folderPath);
    const segments = normalized.split("/").filter(Boolean);
    let current = "";

    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (!existing) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  private buildInitialContent(id: string, title: string, createdAt: string): string {
    return [
      "---",
      `codexSessionId: "${id}"`,
      `title: "${title.replace(/"/g, '\\"')}"`,
      `createdAt: "${createdAt}"`,
      "---",
      "",
      `# ${title}`,
      "",
      ""
    ].join("\n");
  }

  private buildMessageBlock(message: ChatMessage): string {
    const content = message.content.endsWith("\n")
      ? message.content
      : `${message.content}\n`;
    return [`## ${message.role} | ${message.createdAt}`, "", content, ""].join("\n");
  }

  private parseHeader(raw: string): ParsedHeader {
    const fallbackAt = nowIso();
    const fallback: ParsedHeader = {
      id: makeId("session"),
      title: "Untitled Session",
      createdAt: fallbackAt
    };

    const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fm) {
      return fallback;
    }

    const body = fm[1];
    const id = this.readQuotedField(body, "codexSessionId") ?? fallback.id;
    const title = this.readQuotedField(body, "title") ?? fallback.title;
    const createdAt = this.readQuotedField(body, "createdAt") ?? fallback.createdAt;

    return { id, title, createdAt };
  }

  private readQuotedField(frontmatter: string, key: string): string | null {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exact = new RegExp(`^${escaped}:\\s*"([^"]*)"`, "m").exec(frontmatter);
    if (exact?.[1]) return exact[1];

    const loose = new RegExp(`^${escaped}:\\s*(.+)$`, "m").exec(frontmatter);
    return loose?.[1]?.trim() ?? null;
  }

  private parseMessages(raw: string): ChatMessage[] {
    const lines = splitLines(raw);
    const result: ChatMessage[] = [];
    const headerRegex = /^##\s+(user|assistant|system|tool)\s+\|\s+(.+)$/;

    let activeRole: CodexRole | null = null;
    let activeAt = "";
    let buffer: string[] = [];

    const flush = () => {
      if (!activeRole) return;
      const content = buffer.join("\n").trimEnd();
      result.push({
        id: makeId("msg"),
        role: activeRole,
        content,
        createdAt: activeAt
      });
      activeRole = null;
      activeAt = "";
      buffer = [];
    };

    for (const line of lines) {
      const m = headerRegex.exec(line);
      if (m) {
        flush();
        activeRole = m[1] as CodexRole;
        activeAt = m[2].trim();
        continue;
      }

      if (activeRole) {
        buffer.push(line);
      }
    }

    flush();
    return result;
  }
}
