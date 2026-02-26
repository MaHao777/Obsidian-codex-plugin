export type CodexRole = "user" | "assistant" | "system" | "tool";

export interface CodexPluginSettings {
  cliPath: string;
  cliArgs: string;
  requestTemplate: string;
  chatFolder: string;
  allowFileWrite: boolean;
  requireWriteConfirm: boolean;
  includeSelectionByDefault: boolean;
  autoReconnect: boolean;
  responseTimeoutMs: number;
}

export interface RecentSessionIndexEntry {
  id: string;
  title: string;
  filePath: string;
  createdAt: string;
  updatedAt: string;
}

export interface CodexPluginData {
  settings?: Partial<CodexPluginSettings>;
  recentSessions?: RecentSessionIndexEntry[];
}

export interface ChatMessage {
  id: string;
  role: CodexRole;
  content: string;
  createdAt: string;
  requestId?: string;
  streamState?: "streaming" | "done" | "error";
}

export interface ChatSession {
  id: string;
  title: string;
  filePath: string;
  createdAt: string;
  messages: ChatMessage[];
}

export interface PromptContext {
  filePath?: string;
  selection?: string;
  documentText?: string;
}

export interface CodexRequest {
  requestId: string;
  prompt: string;
  context?: PromptContext;
  allowWrite: boolean;
}

export interface PatchProposal {
  targetPath: string;
  diffText: string;
  summary: string;
}

export type CodexEngineState =
  | "offline"
  | "starting"
  | "ready"
  | "busy"
  | "error"
  | "missing-cli";

export interface CodexEngineStatus {
  state: CodexEngineState;
  detail?: string;
}
