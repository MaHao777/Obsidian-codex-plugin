import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { existsSync, readFileSync, unlinkSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { CodexEngineStatus, CodexPluginSettings } from "../types";
import { makeId } from "../utils";

interface SendPromptOptions {
  prompt: string;
  requestId?: string;
  timeoutMs: number;
  onStream?: (chunk: string) => void;
}

interface QueuedPrompt {
  id: string;
  prompt: string;
  timeoutMs: number;
  onStream?: (chunk: string) => void;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
}

interface ProcessRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

type StatusListener = (status: CodexEngineStatus) => void;

export class CodexProcessManager {
  private status: CodexEngineStatus = { state: "offline" };
  private listeners = new Set<StatusListener>();
  private queue: QueuedPrompt[] = [];
  private processingQueue = false;
  private disposed = false;
  private activeProcess: ChildProcessWithoutNullStreams | null = null;

  constructor(private readonly settingsProvider: () => CodexPluginSettings) {}

  onStatusChange(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => this.listeners.delete(listener);
  }

  getStatus(): CodexEngineStatus {
    return this.status;
  }

  async sendPrompt(options: SendPromptOptions): Promise<string> {
    if (this.disposed) {
      throw new Error("CodexProcessManager is disposed.");
    }

    const id = options.requestId ?? makeId("req");
    return await new Promise<string>((resolve, reject) => {
      this.queue.push({
        id,
        prompt: options.prompt,
        timeoutMs: options.timeoutMs,
        onStream: options.onStream,
        resolve,
        reject
      });
      void this.processQueue();
    });
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.ensureReady();
  }

  async stop(): Promise<void> {
    const proc = this.activeProcess;
    this.activeProcess = null;
    if (proc) {
      try {
        proc.kill();
      } catch {
        // Ignore process kill errors.
      }
    }

    while (this.queue.length > 0) {
      const queued = this.queue.shift();
      queued?.reject(new Error("Codex engine stopped before request execution."));
    }

    this.setStatus({ state: "offline", detail: "Stopped." });
  }

  dispose(): void {
    this.disposed = true;
    void this.stop();
    this.listeners.clear();
  }

  private async processQueue(): Promise<void> {
    if (this.processingQueue || this.disposed) return;
    this.processingQueue = true;

    try {
      while (this.queue.length > 0 && !this.disposed) {
        const next = this.queue.shift();
        if (!next) continue;

        try {
          await this.ensureReady();
          const response = await this.runPrompt(next);
          next.resolve(response);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          next.reject(new Error(message));
        }
      }
    } finally {
      this.processingQueue = false;
      if (!this.disposed && !this.activeProcess) {
        this.setStatus({ state: "ready", detail: "Idle." });
      }
    }
  }

  private async ensureReady(): Promise<void> {
    const settings = this.settingsProvider();
    const cliPath = this.resolveCliPath(settings.cliPath);
    this.setStatus({ state: "starting", detail: "Checking Codex CLI..." });

    const cliOk = await this.isCliAvailable(cliPath);
    if (!cliOk) {
      this.setStatus({
        state: "missing-cli",
        detail: `Codex CLI not found: ${cliPath}. Set a valid path in settings.`
      });
      throw new Error("Codex CLI is missing. Install it or set an explicit path in settings.");
    }

    const loginState = await this.checkLoginStatus(cliPath);
    if (loginState === "not-logged-in") {
      this.setStatus({ state: "error", detail: "Codex CLI is not logged in." });
      throw new Error("Codex CLI is not logged in. Run `codex.cmd login` and retry.");
    }

    this.setStatus({ state: "ready", detail: "Idle." });
  }

  private async runPrompt(prompt: QueuedPrompt): Promise<string> {
    if (process.platform !== "win32") {
      this.setStatus({ state: "error", detail: "Windows-only host process for this release." });
      throw new Error("This plugin build currently supports Windows desktop only.");
    }

    const settings = this.settingsProvider();
    const cliPath = this.resolveCliPath(settings.cliPath);
    const outputFile = this.buildOutputFilePath(prompt.id);
    const cliArgs = this.parseCliArgs(settings.cliArgs);
    const args = [
      "exec",
      "--skip-git-repo-check",
      "--color",
      "never",
      "--output-last-message",
      outputFile,
      ...cliArgs,
      "-"
    ];

    this.setStatus({ state: "busy", detail: `Running ${prompt.id}` });
    const result = await this.runProcess({
      executable: cliPath,
      args,
      timeoutMs: prompt.timeoutMs,
      stdinText: prompt.prompt,
      onStdoutChunk: (chunk) => {
        if (chunk.trim().length > 0) {
          prompt.onStream?.(chunk);
        }
      }
    });

    const fileReply = this.readAndDeleteOutputFile(outputFile).trim();
    const stdout = result.stdout.trim();
    const stderr = result.stderr.trim();

    if (result.timedOut) {
      this.setStatus({ state: "error", detail: `Request ${prompt.id} timed out.` });
      throw new Error(`Request timed out after ${prompt.timeoutMs} ms.`);
    }

    if (result.exitCode !== 0) {
      const detail =
        stderr || stdout || fileReply || `Codex CLI exited with non-zero code: ${result.exitCode}`;
      this.setStatus({ state: "error", detail });
      throw new Error(detail);
    }

    if (fileReply.length > 0) {
      this.setStatus({ state: "ready", detail: "Idle." });
      return fileReply;
    }

    if (stdout.length > 0) {
      this.setStatus({ state: "ready", detail: "Idle." });
      return stdout;
    }

    const detail = `Codex returned empty output (stdout=${stdout.length}, stderr=${stderr.length}, file=${fileReply.length}).`;
    this.setStatus({ state: "error", detail });
    throw new Error(`${detail} Please check Codex CLI login/network status and request template.`);
  }

  private async checkLoginStatus(
    cliPath: string
  ): Promise<"logged-in" | "not-logged-in" | "unknown"> {
    const result = await this.runProcess({
      executable: cliPath,
      args: ["login", "status"],
      timeoutMs: 15000
    });

    const merged = `${result.stdout}\n${result.stderr}`.toLowerCase();
    if (merged.includes("not logged in")) {
      return "not-logged-in";
    }
    if (result.exitCode === 0) {
      return "logged-in";
    }
    return "unknown";
  }

  private async runProcess(options: {
    executable: string;
    args: string[];
    timeoutMs: number;
    stdinText?: string;
    onStdoutChunk?: (chunk: string) => void;
  }): Promise<ProcessRunResult> {
    return await new Promise<ProcessRunResult>((resolve, reject) => {
      const spawnSpec = this.buildSpawnSpec(options.executable, options.args);
      const proc = spawn(spawnSpec.executable, spawnSpec.args, {
        windowsHide: true
      });
      this.activeProcess = proc;

      const stdoutChunks: string[] = [];
      const stderrChunks: string[] = [];
      let timedOut = false;

      const timeoutHandle = setTimeout(() => {
        timedOut = true;
        try {
          proc.kill();
        } catch {
          // Ignore process kill errors.
        }
      }, options.timeoutMs);

      proc.stdout.on("data", (chunk) => {
        const text = this.cleanText(this.toUtf8(chunk));
        if (!text) return;
        stdoutChunks.push(text);
        options.onStdoutChunk?.(text);
      });

      proc.stderr.on("data", (chunk) => {
        const text = this.cleanText(this.toUtf8(chunk));
        if (!text) return;
        stderrChunks.push(text);
      });

      proc.on("error", (err) => {
        clearTimeout(timeoutHandle);
        this.activeProcess = null;
        reject(new Error(`Host process error: ${err.message}`));
      });

      proc.on("close", (code) => {
        clearTimeout(timeoutHandle);
        this.activeProcess = null;
        resolve({
          exitCode: code ?? -1,
          stdout: stdoutChunks.join(""),
          stderr: stderrChunks.join(""),
          timedOut
        });
      });

      try {
        if (typeof options.stdinText === "string") {
          proc.stdin.write(options.stdinText);
        }
        proc.stdin.end();
      } catch (err) {
        clearTimeout(timeoutHandle);
        this.activeProcess = null;
        const message = err instanceof Error ? err.message : String(err);
        reject(new Error(`Failed to write process stdin: ${message}`));
      }
    });
  }

  private parseCliArgs(input: string): string[] {
    const result: string[] = [];
    let token = "";
    let quote: "'" | '"' | null = null;

    for (let i = 0; i < input.length; i += 1) {
      const ch = input[i];

      if (quote) {
        if (ch === quote) {
          quote = null;
          continue;
        }
        token += ch;
        continue;
      }

      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }

      if (/\s/.test(ch)) {
        if (token.length > 0) {
          result.push(token);
          token = "";
        }
        continue;
      }

      token += ch;
    }

    if (token.length > 0) {
      result.push(token);
    }
    return result;
  }

  private async isCliAvailable(cliPath: string): Promise<boolean> {
    const trimmed = cliPath.trim();
    if (!trimmed) return false;

    const looksLikePath =
      trimmed.includes("\\") || trimmed.includes("/") || /^[A-Za-z]:/.test(trimmed);

    if (looksLikePath) {
      return existsSync(trimmed);
    }

    return await new Promise<boolean>((resolve) => {
      const where = spawn("where.exe", [trimmed], { windowsHide: true });
      where.on("close", (code) => resolve(code === 0));
      where.on("error", () => resolve(false));
    });
  }

  private resolveCliPath(input: string): string {
    let trimmed = input.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      trimmed = trimmed.slice(1, -1).trim();
    }
    if (!trimmed) return trimmed;
    if (process.platform === "win32" && trimmed.toLowerCase() === "codex") {
      return "codex.cmd";
    }
    return trimmed;
  }

  private buildSpawnSpec(
    executable: string,
    args: string[]
  ): { executable: string; args: string[] } {
    if (process.platform === "win32") {
      const lower = executable.toLowerCase();
      if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
        const cmdline = [this.quoteCmdArg(executable), ...args.map((arg) => this.quoteCmdArg(arg))]
          .join(" ")
          .trim();
        return {
          executable: "cmd.exe",
          args: ["/d", "/s", "/c", cmdline]
        };
      }
    }

    return { executable, args };
  }

  private quoteCmdArg(arg: string): string {
    if (arg.length === 0) {
      return '""';
    }
    const escaped = arg.replace(/"/g, '""');
    if (!/[ \t\n\v"]/.test(arg)) {
      return escaped;
    }
    return `"${escaped}"`;
  }

  private buildOutputFilePath(requestId: string): string {
    const safe = requestId.replace(/[^a-zA-Z0-9_-]/g, "");
    return join(tmpdir(), `codex-plugin-lastmsg-${safe}-${Date.now()}.txt`);
  }

  private readAndDeleteOutputFile(path: string): string {
    if (!existsSync(path)) return "";
    try {
      return this.cleanText(readFileSync(path, "utf8"));
    } catch {
      return "";
    } finally {
      try {
        unlinkSync(path);
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  private setStatus(status: CodexEngineStatus): void {
    this.status = status;
    for (const listener of this.listeners) {
      listener(status);
    }
  }

  private cleanText(input: string): string {
    return input.replace(/\u0000/g, "").replace(/^\uFEFF/, "");
  }

  private toUtf8(chunk: Buffer | string): string {
    if (typeof chunk === "string") return chunk;
    return chunk.toString("utf8");
  }
}
