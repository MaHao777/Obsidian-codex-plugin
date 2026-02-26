import { ItemView, Notice, WorkspaceLeaf } from "obsidian";
import { CODEX_VIEW_TYPE } from "../constants";
import type { CodexSidebarPlugin } from "../main";
import { ChatMessage, ChatSession, PromptContext } from "../types";
import { makeId, nowIso, squashWhitespace, toReadableTime } from "../utils";

export class CodexSidebarView extends ItemView {
  private statusEl: HTMLDivElement | null = null;
  private sessionSelectEl: HTMLSelectElement | null = null;
  private messagesEl: HTMLDivElement | null = null;
  private inputEl: HTMLTextAreaElement | null = null;
  private includeSelectionEl: HTMLInputElement | null = null;
  private sendBtnEl: HTMLButtonElement | null = null;

  private currentSession: ChatSession | null = null;
  private messageBodyById = new Map<string, HTMLDivElement>();
  private statusUnsubscribe: (() => void) | null = null;
  private sending = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly pluginRef: CodexSidebarPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return CODEX_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Codex";
  }

  getIcon(): string {
    return "bot";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("codex-sidebar");

    this.buildToolbar();
    this.buildSessionPicker();
    this.buildStatus();
    this.buildMessages();
    this.buildInputArea();
    this.bindEngineStatus();

    await this.bootstrapInitialSession();
  }

  async onClose(): Promise<void> {
    this.statusUnsubscribe?.();
    this.statusUnsubscribe = null;
    this.messageBodyById.clear();
  }

  async askAboutCurrentSelection(): Promise<void> {
    const context = this.pluginRef.contextBuilder.buildFromActiveEditor({
      includeSelection: true
    });
    if (!context.selection) {
      new Notice("No selected text in current markdown editor.");
      return;
    }

    const quickPrompt = [
      "Analyze the selected text and provide:",
      "1. Issues found",
      "2. Actionable improvements",
      "3. A unified diff if rewrite is needed",
      "",
      context.selection
    ].join("\n");
    if (this.inputEl) {
      this.inputEl.value = quickPrompt;
    }
    await this.handleSend();
  }

  private buildToolbar(): void {
    const toolbar = this.contentEl.createDiv({ cls: "codex-toolbar" });
    const newBtn = toolbar.createEl("button", { text: "New" });
    const reconnectBtn = toolbar.createEl("button", { text: "Reconnect" });
    const applyBtn = toolbar.createEl("button", { text: "Apply Patch" });

    newBtn.onclick = () => {
      void this.createAndSwitchSession("New Session");
    };
    reconnectBtn.onclick = () => {
      void this.pluginRef.reconnectEngine();
    };
    applyBtn.onclick = () => {
      const proposal = this.pluginRef.lastPatchProposal;
      if (!proposal) {
        new Notice("No patch proposal available.");
        return;
      }
      void this.pluginRef.applyPatchProposal(proposal);
    };
  }

  private buildSessionPicker(): void {
    this.sessionSelectEl = this.contentEl.createEl("select", {
      cls: "codex-session-select"
    });
    this.sessionSelectEl.onchange = () => {
      const value = this.sessionSelectEl?.value;
      if (!value) return;
      void this.switchSession(value);
    };
  }

  private buildStatus(): void {
    this.statusEl = this.contentEl.createDiv({
      cls: "codex-status",
      text: "Engine: offline"
    });
  }

  private buildMessages(): void {
    this.messagesEl = this.contentEl.createDiv({ cls: "codex-message-list" });
  }

  private buildInputArea(): void {
    const wrap = this.contentEl.createDiv({ cls: "codex-input-wrap" });
    this.inputEl = wrap.createEl("textarea");
    this.inputEl.placeholder = "Ask Codex about your note...";

    const actions = wrap.createDiv({ cls: "codex-actions" });
    const left = actions.createDiv({ cls: "left" });
    this.includeSelectionEl = left.createEl("input", { type: "checkbox" });
    this.includeSelectionEl.checked = this.pluginRef.settings.includeSelectionByDefault;
    left.createSpan({ text: "Include selection context" });

    const right = actions.createDiv({ cls: "right" });
    this.sendBtnEl = right.createEl("button", { text: "Send" });
    this.sendBtnEl.addClass("mod-cta");
    this.sendBtnEl.onclick = () => {
      void this.handleSend();
    };
  }

  private bindEngineStatus(): void {
    this.statusUnsubscribe = this.pluginRef.codexProcessManager.onStatusChange((status) => {
      if (!this.statusEl) return;
      const detail = status.detail ? ` (${status.detail})` : "";
      this.statusEl.setText(`Engine: ${status.state}${detail}`);
    });
  }

  private async bootstrapInitialSession(): Promise<void> {
    await this.refreshSessionOptions();
    const recent = this.pluginRef.getRecentSessions();
    if (recent.length > 0) {
      try {
        await this.switchSession(recent[0].filePath);
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        new Notice(`Failed to open recent session: ${message}`);
      }
    }
    await this.createAndSwitchSession("New Session");
  }

  private async createAndSwitchSession(title: string): Promise<void> {
    const session = await this.pluginRef.createSession(title);
    this.currentSession = session;
    this.pluginRef.setLastPatchProposal(null);
    await this.refreshSessionOptions(session.filePath);
    this.renderMessages();
  }

  private async switchSession(filePath: string): Promise<void> {
    const session = await this.pluginRef.loadSession(filePath);
    this.currentSession = session;
    this.pluginRef.setLastPatchProposal(null);
    await this.refreshSessionOptions(session.filePath);
    this.renderMessages();
  }

  private async refreshSessionOptions(selectedPath?: string): Promise<void> {
    if (!this.sessionSelectEl) return;

    const sessions = this.pluginRef.getRecentSessions();
    this.sessionSelectEl.empty();

    for (const session of sessions) {
      const opt = this.sessionSelectEl.createEl("option");
      opt.value = session.filePath;
      opt.text = `${session.title} (${session.updatedAt.slice(0, 16).replace("T", " ")})`;
    }

    const currentValue = selectedPath ?? this.currentSession?.filePath;
    if (currentValue) {
      this.sessionSelectEl.value = currentValue;
    }
  }

  private renderMessages(): void {
    if (!this.messagesEl) return;

    this.messageBodyById.clear();
    this.messagesEl.empty();

    if (!this.currentSession) return;
    for (const msg of this.currentSession.messages) {
      this.appendMessageToUI(msg);
    }
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  private appendMessageToUI(message: ChatMessage): HTMLDivElement | null {
    if (!this.messagesEl) return null;

    const row = this.messagesEl.createDiv({
      cls: `codex-message ${
        message.role === "user" ? "codex-message-user" : "codex-message-assistant"
      }`
    });
    row.createDiv({
      cls: "codex-message-meta",
      text: `${message.role} | ${toReadableTime(message.createdAt)}`
    });
    const body = row.createDiv({ text: message.content });
    this.messageBodyById.set(message.id, body);
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    return body;
  }

  private setMessageBody(messageId: string, content: string): void {
    const body = this.messageBodyById.get(messageId);
    if (!body) return;
    body.setText(content);
    if (this.messagesEl) {
      this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    }
  }

  private setBusy(busy: boolean): void {
    this.sending = busy;
    if (this.sendBtnEl) this.sendBtnEl.disabled = busy;
    if (this.inputEl) this.inputEl.disabled = busy;
  }

  private buildPrompt(userInput: string, context: PromptContext): string {
    const history = (this.currentSession?.messages ?? [])
      .filter((msg) => msg.content.trim().length > 0)
      .slice(-12)
      .map((msg) => `${msg.role.toUpperCase()}:\n${msg.content}`)
      .join("\n\n");
    const contextBlock = this.pluginRef.contextBuilder.formatContextBlock(context);

    return [
      "You are Codex integrated into Obsidian.",
      "If you propose file changes, include a unified diff in a fenced ```diff block.",
      contextBlock ? `Context:\n${contextBlock}` : "",
      history ? `Conversation history:\n${history}` : "",
      `Latest user request:\n${userInput}`
    ]
      .filter((part) => part.length > 0)
      .join("\n\n");
  }

  private async ensureActiveSessionForPrompt(prompt: string): Promise<ChatSession> {
    if (this.currentSession) return this.currentSession;
    const title = squashWhitespace(prompt).slice(0, 60) || "New Session";
    const session = await this.pluginRef.createSession(title);
    this.currentSession = session;
    await this.refreshSessionOptions(session.filePath);
    return session;
  }

  private async handleSend(): Promise<void> {
    if (this.sending) return;
    if (!this.inputEl) return;

    const userInput = this.inputEl.value.trim();
    if (!userInput) return;

    const session = await this.ensureActiveSessionForPrompt(userInput);
    const userMessage: ChatMessage = {
      id: makeId("msg"),
      role: "user",
      content: userInput,
      createdAt: nowIso()
    };

    session.messages.push(userMessage);
    this.appendMessageToUI(userMessage);
    await this.pluginRef.appendMessage(session, userMessage);

    this.inputEl.value = "";
    this.setBusy(true);

    const context = this.pluginRef.contextBuilder.buildFromActiveEditor({
      includeSelection: this.includeSelectionEl?.checked ?? false
    });
    const prompt = this.buildPrompt(userInput, context);

    const assistantMessage: ChatMessage = {
      id: makeId("msg"),
      role: "assistant",
      content: "",
      createdAt: nowIso(),
      requestId: makeId("req"),
      streamState: "streaming"
    };

    session.messages.push(assistantMessage);
    this.appendMessageToUI(assistantMessage);

    try {
      const response = await this.pluginRef.codexProcessManager.sendPrompt({
        requestId: assistantMessage.requestId,
        prompt,
        timeoutMs: this.pluginRef.settings.responseTimeoutMs,
        onStream: (chunk) => {
          assistantMessage.content += chunk;
          this.setMessageBody(assistantMessage.id, assistantMessage.content);
        }
      });

      assistantMessage.content = response;
      assistantMessage.streamState = "done";
      this.setMessageBody(assistantMessage.id, assistantMessage.content);
      await this.pluginRef.appendMessage(session, assistantMessage);
      await this.refreshSessionOptions(session.filePath);

      const activeFilePath = this.pluginRef.contextBuilder.getActiveMarkdownFile()?.path;
      const proposal = this.pluginRef.patchApplyService.extractProposal(
        assistantMessage.content,
        activeFilePath
      );
      this.pluginRef.setLastPatchProposal(proposal);
      if (proposal) {
        new Notice(`Patch proposal detected for ${proposal.targetPath}`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      assistantMessage.content = `[Error] ${message}`;
      assistantMessage.streamState = "error";
      this.setMessageBody(assistantMessage.id, assistantMessage.content);
      await this.pluginRef.appendMessage(session, assistantMessage);
      new Notice(`Codex request failed: ${message}`);
    } finally {
      this.setBusy(false);
    }
  }
}
