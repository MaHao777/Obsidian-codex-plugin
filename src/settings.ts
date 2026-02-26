import { CodexPluginSettings } from "./types";

export const LEGACY_REQUEST_TEMPLATE = '& "{CLI_PATH}" {CLI_ARGS} {PROMPT_VAR}';
export const PREVIOUS_DEFAULT_REQUEST_TEMPLATE =
  '& "{CLI_PATH}" exec --skip-git-repo-check --color never {CLI_ARGS} {PROMPT_VAR}';
export const DEFAULT_REQUEST_TEMPLATE =
  '$__codexPrompt | & "{CLI_PATH}" exec --skip-git-repo-check --color never --output-last-message "{OUTPUT_FILE}" {CLI_ARGS} -';

export const DEFAULT_SETTINGS: CodexPluginSettings = {
  cliPath: "codex.cmd",
  cliArgs: "",
  requestTemplate: DEFAULT_REQUEST_TEMPLATE,
  chatFolder: "Codex Chats",
  allowFileWrite: false,
  requireWriteConfirm: true,
  includeSelectionByDefault: true,
  autoReconnect: true,
  responseTimeoutMs: 120000
};
