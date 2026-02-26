# Codex Sidebar (Obsidian Plugin)

Integrates local Codex CLI into an Obsidian desktop sidebar so you can chat without switching to a terminal.

## Features

- Sidebar chat panel with streaming responses
- Long-running PowerShell host process that executes Codex requests
- Context injection from current note + selected text
- Conversation persistence to Markdown files (`Codex Chats/...`)
- Optional write mode with diff preview and manual confirmation
- CLI detection + setup guidance when missing

## Current scope

- Obsidian Desktop only
- Windows only (first release)

## Development

```bash
npm install
npm run build
```

Copy `manifest.json`, `main.js`, and `styles.css` into:

```text
<vault>/.obsidian/plugins/codex-sidebar/
```

## Default assumptions

- Desktop only
- Windows only (first release)
- Local Codex executable defaults to `codex.cmd` on Windows
- Safe defaults: file write disabled, confirmation required when enabled

## Request template

Default template:

```text
$__codexPrompt | & "{CLI_PATH}" exec --skip-git-repo-check --color never --output-last-message "{OUTPUT_FILE}" {CLI_ARGS} -
```

Placeholders:

- `{CLI_PATH}`: executable or full path from settings
- `{CLI_ARGS}`: static args from settings
- `{PROMPT_VAR}`: request prompt variable in host PowerShell process
- `{REQUEST_ID}`: request ID if your command needs it
- `{OUTPUT_FILE}`: temp file path for Codex final message output
