import { App, PluginSettingTab, Setting } from "obsidian";
import type { CodexSidebarPlugin } from "../main";
import { DEFAULT_REQUEST_TEMPLATE } from "../settings";

export class CodexSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly pluginRef: CodexSidebarPlugin) {
    super(app, pluginRef);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Codex Sidebar Settings" });

    new Setting(containerEl)
      .setName("CLI command or path")
      .setDesc(
        "Default is `codex.cmd` on Windows to avoid PowerShell script policy issues. " +
          "You can set a full executable path."
      )
      .addText((text) =>
        text
          .setPlaceholder("codex.cmd")
          .setValue(this.pluginRef.settings.cliPath)
          .onChange(async (value) => {
            await this.pluginRef.updateSettings({ cliPath: value.trim() || "codex.cmd" });
          })
      );

    new Setting(containerEl)
      .setName("CLI static args")
      .setDesc("Optional static args injected into each request.")
      .addText((text) =>
        text.setValue(this.pluginRef.settings.cliArgs).onChange(async (value) => {
          await this.pluginRef.updateSettings({ cliArgs: value });
        })
      );

    new Setting(containerEl)
      .setName("Request command template")
      .setDesc(
        "Placeholders: {CLI_PATH}, {CLI_ARGS}, {PROMPT_VAR}, {REQUEST_ID}, {OUTPUT_FILE}. " +
          "Default uses non-interactive `exec` mode."
      )
      .addTextArea((area) =>
        area
          .setValue(this.pluginRef.settings.requestTemplate)
          .onChange(async (value) => {
            await this.pluginRef.updateSettings({
              requestTemplate: value.trim() || DEFAULT_REQUEST_TEMPLATE
            });
          })
      );

    new Setting(containerEl)
      .setName("Chat folder")
      .setDesc("Vault folder where conversations are persisted as Markdown.")
      .addText((text) =>
        text
          .setPlaceholder("Codex Chats")
          .setValue(this.pluginRef.settings.chatFolder)
          .onChange(async (value) => {
            await this.pluginRef.updateSettings({ chatFolder: value.trim() || "Codex Chats" });
          })
      );

    new Setting(containerEl)
      .setName("Allow file write")
      .setDesc("If disabled, Codex can only propose changes, not apply them.")
      .addToggle((toggle) =>
        toggle.setValue(this.pluginRef.settings.allowFileWrite).onChange(async (value) => {
          await this.pluginRef.updateSettings({ allowFileWrite: value });
          this.display();
        })
      );

    new Setting(containerEl)
      .setName("Require confirmation before write")
      .setDesc("Shows patch preview modal and requires explicit apply.")
      .addToggle((toggle) =>
        toggle
          .setDisabled(!this.pluginRef.settings.allowFileWrite)
          .setValue(this.pluginRef.settings.requireWriteConfirm)
          .onChange(async (value) => {
            await this.pluginRef.updateSettings({ requireWriteConfirm: value });
          })
      );

    new Setting(containerEl)
      .setName("Include current selection by default")
      .setDesc("When enabled, selected text is automatically attached as context.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.pluginRef.settings.includeSelectionByDefault)
          .onChange(async (value) => {
            await this.pluginRef.updateSettings({ includeSelectionByDefault: value });
          })
      );

    new Setting(containerEl)
      .setName("Auto reconnect")
      .setDesc("Reconnect host process when manually triggered or after restart.")
      .addToggle((toggle) =>
        toggle.setValue(this.pluginRef.settings.autoReconnect).onChange(async (value) => {
          await this.pluginRef.updateSettings({ autoReconnect: value });
        })
      );

    new Setting(containerEl)
      .setName("Response timeout (ms)")
      .setDesc("Max wait time for each request.")
      .addText((text) =>
        text
          .setValue(String(this.pluginRef.settings.responseTimeoutMs))
          .onChange(async (value) => {
            const parsed = Number(value);
            if (Number.isFinite(parsed) && parsed >= 1000) {
              await this.pluginRef.updateSettings({ responseTimeoutMs: Math.round(parsed) });
            }
          })
      );
  }
}
