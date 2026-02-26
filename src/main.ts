import { Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { CODEX_VIEW_TYPE } from "./constants";
import { CodexProcessManager } from "./core/CodexProcessManager";
import {
  DEFAULT_REQUEST_TEMPLATE,
  DEFAULT_SETTINGS,
  LEGACY_REQUEST_TEMPLATE,
  PREVIOUS_DEFAULT_REQUEST_TEMPLATE
} from "./settings";
import { ContextBuilder } from "./services/ContextBuilder";
import {
  ApplyProposalResult,
  PatchApplyService
} from "./services/PatchApplyService";
import { ConversationStore } from "./storage/ConversationStore";
import {
  ChatMessage,
  ChatSession,
  CodexPluginData,
  CodexPluginSettings,
  PatchProposal,
  RecentSessionIndexEntry
} from "./types";
import { nowIso } from "./utils";
import { CodexSettingTab } from "./ui/CodexSettingTab";
import { CodexSidebarView } from "./ui/CodexSidebarView";

export class CodexSidebarPlugin extends Plugin {
  settings: CodexPluginSettings = { ...DEFAULT_SETTINGS };
  recentSessions: RecentSessionIndexEntry[] = [];
  lastPatchProposal: PatchProposal | null = null;

  readonly contextBuilder = new ContextBuilder(this.app);
  readonly patchApplyService = new PatchApplyService(this.app);
  readonly conversationStore = new ConversationStore(this.app, () => this.settings.chatFolder);
  readonly codexProcessManager = new CodexProcessManager(() => this.settings);

  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  async onload(): Promise<void> {
    await this.loadPluginData();

    this.registerView(
      CODEX_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new CodexSidebarView(leaf, this)
    );

    this.addRibbonIcon("bot", "Open Codex Sidebar", () => {
      void this.openSidebar();
    });

    this.addCommand({
      id: "codex-open-chat",
      name: "Codex: Open Chat",
      callback: () => {
        void this.openSidebar();
      }
    });

    this.addCommand({
      id: "codex-ask-selection",
      name: "Codex: Ask About Current Selection",
      callback: () => {
        void this.askSelectionFromCommand();
      }
    });

    this.addCommand({
      id: "codex-reconnect-engine",
      name: "Codex: Reconnect Engine",
      callback: () => {
        void this.reconnectEngine();
      }
    });

    this.addCommand({
      id: "codex-apply-last-patch",
      name: "Codex: Apply Last Patch (Preview First)",
      callback: () => {
        void this.applyLastPatchFromCommand();
      }
    });

    this.addSettingTab(new CodexSettingTab(this.app, this));
  }

  async onunload(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.savePluginData();

    this.codexProcessManager.dispose();

    const leaves = this.app.workspace.getLeavesOfType(CODEX_VIEW_TYPE);
    for (const leaf of leaves) {
      leaf.detach();
    }
  }

  async updateSettings(patch: Partial<CodexPluginSettings>): Promise<void> {
    this.settings = {
      ...this.settings,
      ...patch
    };
    this.savePluginDataDebounced();
  }

  getRecentSessions(): RecentSessionIndexEntry[] {
    return [...this.recentSessions];
  }

  async createSession(title: string): Promise<ChatSession> {
    const session = await this.conversationStore.createSession(title);
    this.upsertSessionIndex(session);
    return session;
  }

  async loadSession(filePath: string): Promise<ChatSession> {
    const session = await this.conversationStore.loadSession(filePath);
    this.upsertSessionIndex(session);
    return session;
  }

  async appendMessage(session: ChatSession, message: ChatMessage): Promise<void> {
    await this.conversationStore.appendMessage(session.filePath, message);
    this.touchSessionIndex(session.filePath);
  }

  setLastPatchProposal(proposal: PatchProposal | null): void {
    this.lastPatchProposal = proposal;
  }

  async applyPatchProposal(proposal: PatchProposal): Promise<ApplyProposalResult> {
    if (!this.settings.allowFileWrite) {
      new Notice("File write is disabled. Enable it in Codex Sidebar settings.");
      return {
        applied: false,
        targetPath: proposal.targetPath,
        error: "Write disabled"
      };
    }

    return await this.patchApplyService.applyProposal(proposal, {
      requireConfirm: this.settings.requireWriteConfirm
    });
  }

  async openSidebar(): Promise<CodexSidebarView> {
    const existing = this.app.workspace.getLeavesOfType(CODEX_VIEW_TYPE);
    const leaf = existing[0] ?? this.app.workspace.getRightLeaf(false);
    await leaf.setViewState({
      type: CODEX_VIEW_TYPE,
      active: true
    });
    this.app.workspace.revealLeaf(leaf);

    const view = leaf.view;
    if (!(view instanceof CodexSidebarView)) {
      throw new Error("Unexpected sidebar view type.");
    }
    return view;
  }

  async reconnectEngine(): Promise<void> {
    try {
      await this.codexProcessManager.restart();
      new Notice("Codex engine reconnected.");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(`Reconnect failed: ${message}`);
    }
  }

  async askSelectionFromCommand(): Promise<void> {
    const view = await this.openSidebar();
    await view.askAboutCurrentSelection();
  }

  async applyLastPatchFromCommand(): Promise<void> {
    if (!this.lastPatchProposal) {
      new Notice("No patch proposal found in current session yet.");
      return;
    }
    await this.applyPatchProposal(this.lastPatchProposal);
  }

  private async loadPluginData(): Promise<void> {
    const raw = ((await this.loadData()) as CodexPluginData | null) ?? null;
    const merged: CodexPluginSettings = {
      ...DEFAULT_SETTINGS,
      ...(raw?.settings ?? {})
    };

    // Migrate old interactive defaults that cause request timeouts in plugin usage.
    if (
      !raw?.settings?.requestTemplate ||
      raw.settings.requestTemplate === LEGACY_REQUEST_TEMPLATE ||
      raw.settings.requestTemplate === PREVIOUS_DEFAULT_REQUEST_TEMPLATE
    ) {
      merged.requestTemplate = DEFAULT_REQUEST_TEMPLATE;
    }

    if (!raw?.settings?.cliPath || raw.settings.cliPath === "codex") {
      merged.cliPath = "codex.cmd";
    }

    this.settings = merged;
    this.recentSessions = raw?.recentSessions ?? [];
  }

  private async savePluginData(): Promise<void> {
    const data: CodexPluginData = {
      settings: this.settings,
      recentSessions: this.recentSessions
    };
    await this.saveData(data);
  }

  private savePluginDataDebounced(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.savePluginData();
    }, 250);
  }

  private upsertSessionIndex(session: ChatSession): void {
    const createdAt = session.createdAt || nowIso();
    const updatedAt = nowIso();
    const entry: RecentSessionIndexEntry = {
      id: session.id,
      title: session.title,
      filePath: session.filePath,
      createdAt,
      updatedAt
    };

    this.recentSessions = this.recentSessions.filter(
      (item) => item.filePath !== session.filePath && item.id !== session.id
    );
    this.recentSessions.unshift(entry);
    this.recentSessions = this.recentSessions.slice(0, 50);
    this.savePluginDataDebounced();
  }

  private touchSessionIndex(filePath: string): void {
    const index = this.recentSessions.findIndex((item) => item.filePath === filePath);
    if (index < 0) return;
    const existing = this.recentSessions[index];
    const updated: RecentSessionIndexEntry = {
      ...existing,
      updatedAt: nowIso()
    };
    this.recentSessions.splice(index, 1);
    this.recentSessions.unshift(updated);
    this.savePluginDataDebounced();
  }
}

export default CodexSidebarPlugin;
