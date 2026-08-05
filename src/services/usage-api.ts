import {
  execFile,
  spawn,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, stat } from "node:fs/promises";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  resolve as resolvePath,
} from "node:path";
import { createInterface, type Interface as ReadlineInterface } from "node:readline";

const INITIALIZE_TIMEOUT_MS = 10_000;
const READ_TIMEOUT_MS = 20_000;
const READ_ATTEMPTS = 2;
const MAX_JSONL_LINE_LENGTH = 2 * 1024 * 1024;

type JsonRecord = Record<string, unknown>;

type PendingRequest = {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

type ResolvedCommand = {
  executable: string;
  args: string[];
};

type AllowedRequestMethod = "initialize" | "account/rateLimits/read";

const ALLOWED_REQUEST_METHODS = new Set<string>([
  "initialize",
  "account/rateLimits/read",
]);

const SAFE_CHILD_ENVIRONMENT_KEYS = [
  "PATH",
  "Path",
  "PATHEXT",
  "SystemRoot",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "ComSpec",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "CODEX_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "TZ",
] as const;

export class CodexCliNotFoundError extends Error {
  constructor() {
    super("Codex CLI was not found on PATH");
    this.name = "CodexCliNotFoundError";
  }
}

export class CodexNotSignedInError extends Error {
  constructor() {
    super("Codex is not signed in with a ChatGPT account");
    this.name = "CodexNotSignedInError";
  }
}

export class CodexAppServerTimeoutError extends Error {
  constructor(public readonly method: string) {
    super(`Codex app-server timed out while handling ${method}`);
    this.name = "CodexAppServerTimeoutError";
  }
}

export class CodexAppServerUnavailableError extends Error {
  constructor() {
    super("Codex app-server is unavailable");
    this.name = "CodexAppServerUnavailableError";
  }
}

export class CodexAppServerRequestError extends Error {
  constructor(public readonly method: string, public readonly code: number | null) {
    super(`Codex app-server rejected ${method}`);
    this.name = "CodexAppServerRequestError";
  }
}

/**
 * Minimal JSONL client for the local Codex app-server.
 *
 * The client never reads auth files, never receives an access token, and
 * deliberately discards stderr and all unrelated protocol payloads. Codex
 * itself owns login, token storage, and token refresh.
 */
export class CodexAppServerClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private lines: ReadlineInterface | null = null;
  private startPromise: Promise<void> | null = null;
  private ready = false;
  private nextRequestId = 1;
  private pending = new Map<string, PendingRequest>();
  private rateLimitsUpdatedHandler: (() => void) | null = null;
  private lifecycleGeneration = 0;
  private readGeneration = 0;
  private sessionStartCount = 0;
  private lastReadAttemptCount = 0;

  constructor(
    private readonly commandResolver: () => Promise<ResolvedCommand> =
      resolveCodexCommand,
  ) {
    // Best effort for normal host shutdown. The normal lifecycle is driven by
    // UsageService subscriptions and stops the child as soon as no dial uses it.
    process.once("exit", () => this.stop());
  }

  setRateLimitsUpdatedHandler(handler: (() => void) | null): void {
    this.rateLimitsUpdatedHandler = handler;
  }

  async readRateLimits(): Promise<unknown> {
    const readGeneration = ++this.readGeneration;
    this.lastReadAttemptCount = 0;
    let lastError: Error = new CodexAppServerUnavailableError();

    for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
      if (readGeneration !== this.readGeneration) {
        throw new CodexAppServerUnavailableError();
      }
      // Codex owns and refreshes the login state. A long-lived app-server can
      // retain an invalidated session when another Codex process rotates it,
      // so every read starts a fresh official helper. The plugin never needs
      // to inspect an auth file or receive a credential itself.
      this.stopSession();
      this.lastReadAttemptCount = attempt;
      try {
        await this.ensureStarted();
        const result = await this.request(
          "account/rateLimits/read",
          undefined,
          READ_TIMEOUT_MS,
        );
        if (readGeneration !== this.readGeneration) {
          throw new CodexAppServerUnavailableError();
        }
        return result;
      } catch (error) {
        if (readGeneration !== this.readGeneration) {
          throw new CodexAppServerUnavailableError();
        }
        lastError =
          error instanceof Error ? error : new CodexAppServerUnavailableError();
      }
    }

    // Never leave a failed helper marked ready for the next poll.
    if (readGeneration === this.readGeneration) this.stopSession();
    throw lastError;
  }

  getSessionStartCount(): number {
    return this.sessionStartCount;
  }

  getLastReadAttemptCount(): number {
    return this.lastReadAttemptCount;
  }

  stop(): void {
    // Public stop is terminal for every read already in progress. A later read
    // gets its own generation and cannot be disrupted by an abandoned retry.
    this.readGeneration += 1;
    this.stopSession();
  }

  private stopSession(): void {
    this.lifecycleGeneration += 1;
    const child = this.child;
    this.child = null;
    this.ready = false;
    this.startPromise = null;

    this.lines?.close();
    this.lines = null;
    this.rejectPending(new CodexAppServerUnavailableError());

    if (child === null || child.exitCode !== null) return;

    // Close JSONL input first so native app-server builds can exit cleanly.
    try {
      child.stdin.end();
    } catch {
      // The process may already be closing.
    }

    try {
      child.kill("SIGTERM");
    } catch {
      // Nothing else to do during teardown.
    }
  }

  private async ensureStarted(): Promise<void> {
    if (this.ready && this.child !== null) return;
    if (this.startPromise !== null) return this.startPromise;

    const generation = this.lifecycleGeneration;
    const attempt = this.startProcess(generation);
    this.startPromise = attempt;
    try {
      await attempt;
    } finally {
      if (this.startPromise === attempt) this.startPromise = null;
    }
  }

  private async startProcess(generation: number): Promise<void> {
    const command = await this.commandResolver();
    // stop() may have been called while command discovery was in progress.
    // Never spawn a late/orphaned helper after the final dial disappeared.
    if (generation !== this.lifecycleGeneration) {
      throw new CodexAppServerUnavailableError();
    }
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(command.executable, command.args, {
        env: safeChildEnvironment(),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch {
      throw new CodexAppServerUnavailableError();
    }

    this.child = child;
    this.sessionStartCount += 1;

    // Never log or retain app-server stderr: future CLI versions may include
    // account-related diagnostics there. Draining prevents pipe backpressure.
    child.stderr.resume();
    child.stdin.on("error", () => {
      this.handleProcessEnd(child);
    });
    child.once("error", () => {
      this.handleProcessEnd(child);
    });
    child.once("exit", () => {
      this.handleProcessEnd(child);
    });

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    this.lines = lines;
    lines.on("line", (line) => this.handleLine(child, line));

    try {
      await this.request(
        "initialize",
        {
          clientInfo: {
            name: "codex-usage-streamdeck",
            title: "Codex Usage for Stream Deck",
            version: "1.1.1",
          },
          capabilities: {
            experimentalApi: false,
            requestAttestation: false,
            optOutNotificationMethods: [],
          },
        },
        INITIALIZE_TIMEOUT_MS,
      );
      if (generation !== this.lifecycleGeneration) {
        throw new CodexAppServerUnavailableError();
      }
      this.writeMessage({ method: "initialized" });
      this.ready = true;
    } catch (error) {
      // A newer read may already own a different child. Never let teardown
      // from an abandoned initialization terminate that replacement session.
      if (this.child === child) this.stopSession();
      throw error;
    }
  }

  private request(
    method: string,
    params: unknown,
    timeoutMs: number,
  ): Promise<unknown> {
    if (!isAllowedRequestMethod(method)) {
      return Promise.reject(new CodexAppServerRequestError(method, null));
    }
    const id = this.nextRequestId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(String(id));
        reject(new CodexAppServerTimeoutError(method));
      }, timeoutMs);
      timer.unref?.();

      this.pending.set(String(id), { method, resolve, reject, timer });
      try {
        const message: JsonRecord = { id, method };
        if (params !== undefined) message.params = params;
        this.writeMessage(message);
      } catch {
        clearTimeout(timer);
        this.pending.delete(String(id));
        reject(new CodexAppServerUnavailableError());
      }
    });
  }

  private writeMessage(message: JsonRecord): void {
    const child = this.child;
    if (child === null || child.exitCode !== null || !child.stdin.writable) {
      throw new CodexAppServerUnavailableError();
    }
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private handleLine(child: ChildProcessWithoutNullStreams, line: string): void {
    if (this.child !== child || line.length === 0) return;
    if (line.length > MAX_JSONL_LINE_LENGTH) {
      this.failProtocol(child);
      return;
    }

    let value: unknown;
    try {
      value = JSON.parse(line) as unknown;
    } catch {
      // A malformed diagnostic line must not crash the plugin. A valid
      // response can still follow; the request timeout is the final guard.
      return;
    }
    const message = asRecord(value);
    if (message === null) return;

    if (typeof message.method === "string") {
      if (message.id !== undefined && message.id !== null) {
        this.rejectServerRequest(message);
        return;
      }

      // Notifications are treated only as a refresh hint. Their params are
      // intentionally never inspected, retained, or logged.
      if (message.method !== "account/rateLimits/updated") return;
      try {
        this.rateLimitsUpdatedHandler?.();
      } catch {
        // Polling remains the source of truth if a callback misbehaves.
      }
      return;
    }

    if (message.id !== undefined && message.id !== null) {
      this.handleResponse(message);
    }
  }

  private rejectServerRequest(message: JsonRecord): void {
    const id = message.id;
    if (typeof id !== "number" && typeof id !== "string") return;
    try {
      this.writeMessage({
        id,
        error: { code: -32601, message: "Unsupported server request" },
      });
    } catch {
      // A closed process is handled by its normal lifecycle callbacks.
    }
  }

  private handleResponse(message: JsonRecord): void {
    const id = message.id;
    if (typeof id !== "number" && typeof id !== "string") return;
    const pending = this.pending.get(String(id));
    if (pending === undefined) return;

    this.pending.delete(String(id));
    clearTimeout(pending.timer);

    const rpcError = asRecord(message.error);
    if (rpcError !== null) {
      const rawMessage = typeof rpcError.message === "string" ? rpcError.message : "";
      const lower = rawMessage.toLowerCase();
      if (
        lower.includes("not logged in") ||
        lower.includes("not signed in") ||
        lower.includes("unauthorized") ||
        lower.includes("authentication") ||
        lower.includes("chatgpt account")
      ) {
        pending.reject(new CodexNotSignedInError());
        return;
      }
      const code = typeof rpcError.code === "number" ? rpcError.code : null;
      pending.reject(new CodexAppServerRequestError(pending.method, code));
      return;
    }

    pending.resolve(message.result);
  }

  private failProtocol(child: ChildProcessWithoutNullStreams): void {
    if (this.child !== child) return;
    this.rejectPending(new CodexAppServerUnavailableError());
    this.stopSession();
  }

  private handleProcessEnd(child: ChildProcessWithoutNullStreams): void {
    if (this.child !== child) return;
    this.child = null;
    this.ready = false;
    this.lines?.close();
    this.lines = null;
    this.rejectPending(new CodexAppServerUnavailableError());
  }

  private rejectPending(error: Error): void {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }
}

async function resolveCodexCommand(): Promise<ResolvedCommand> {
  if (process.platform !== "win32") {
    const executable = await findUnixCodexExecutable();
    if (executable === null) throw new CodexCliNotFoundError();
    return {
      executable,
      args: ["app-server", "--stdio"],
    };
  }

  const whereExecutable = await windowsSystemExecutable("where.exe");
  if (whereExecutable === null) throw new CodexCliNotFoundError();

  const nativeFromPath = await validWhereResults(
    whereExecutable,
    "codex.exe",
    "codex.exe",
  );
  for (const executable of nativeFromPath) {
    if (await isTrustedWindowsCodex(executable)) {
      return { executable, args: ["app-server", "--stdio"] };
    }
  }

  const commandWrappers = await validWhereResults(
    whereExecutable,
    "codex.cmd",
    "codex.cmd",
  );
  const appData = process.env.APPDATA;
  if (appData !== undefined && isAbsolute(appData)) {
    const standardNpmWrapper = join(appData, "npm", "codex.cmd");
    if (
      await isFile(standardNpmWrapper, "codex.cmd") &&
      !commandWrappers.some((path) => path.toLowerCase() === standardNpmWrapper.toLowerCase())
    ) {
      commandWrappers.push(resolvePath(standardNpmWrapper));
    }
  }

  // Standard npm installs keep the native executable beside the JS package.
  // Prefer it so process ownership and termination remain one-to-one.
  for (const commandWrapper of commandWrappers) {
    const bundledCandidates = await findBundledWindowsExecutables(commandWrapper);
    for (const executable of bundledCandidates) {
      if (await isTrustedWindowsCodex(executable)) {
        return { executable, args: ["app-server", "--stdio"] };
      }
    }
  }

  // Never interpolate a package-manager shim into cmd.exe. Standard Codex
  // CLI installations include the native executable; if it is missing, fail
  // closed and direct the user to repair/update the CLI.
  throw new CodexCliNotFoundError();
}

async function findExecutableOnPath(name: string): Promise<string | null> {
  const pathValue = process.env.PATH ?? process.env.Path ?? "";
  for (const rawDirectory of pathValue.split(delimiter)) {
    const directory = rawDirectory.trim().replace(/^"|"$/gu, "");
    if (directory.length === 0) continue;
    const candidate = resolvePath(directory, name);
    if (await isExecutableFile(candidate, name)) return candidate;
  }
  return null;
}

async function findUnixCodexExecutable(): Promise<string | null> {
  const fromPath = await findExecutableOnPath("codex");
  if (fromPath !== null) return fromPath;

  const candidates = ["/opt/homebrew/bin/codex", "/usr/local/bin/codex"];
  const home = process.env.HOME;
  if (home !== undefined && isAbsolute(home)) {
    candidates.push(
      join(home, ".local", "bin", "codex"),
      join(home, ".npm-global", "bin", "codex"),
      join(home, ".volta", "bin", "codex"),
      join(home, "Library", "pnpm", "codex"),
    );
  }

  for (const candidate of candidates) {
    if (await isExecutableFile(candidate, "codex")) return resolvePath(candidate);
  }
  return null;
}

async function windowsSystemExecutable(name: string): Promise<string | null> {
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  if (!isAbsolute(systemRoot)) return null;
  const candidate = join(systemRoot, "System32", name);
  return (await isFile(candidate, name)) ? candidate : null;
}

async function validWhereResults(
  whereExecutable: string,
  query: string,
  expectedBasename: string,
): Promise<string[]> {
  const stdout = await execFileText(whereExecutable, [query]);
  const matches: string[] = [];
  for (const line of stdout.split(/\r?\n/u)) {
    const candidate = line.trim();
    if (await isFile(candidate, expectedBasename)) matches.push(resolvePath(candidate));
  }
  return matches;
}

function execFileText(
  executable: string,
  args: string[],
  timeout = 3_000,
  environmentOverrides: NodeJS.ProcessEnv = {},
): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      executable,
      args,
      {
        encoding: "utf8",
        env: { ...safeChildEnvironment(), ...environmentOverrides },
        timeout,
        windowsHide: true,
      },
      (error, stdout) => {
        resolve(error === null && typeof stdout === "string" ? stdout : "");
      },
    );
  });
}

async function findBundledWindowsExecutables(
  commandWrapper: string,
): Promise<string[]> {
  const target =
    process.arch === "arm64"
      ? { packageName: "codex-win32-arm64", triple: "aarch64-pc-windows-msvc" }
      : process.arch === "x64"
        ? { packageName: "codex-win32-x64", triple: "x86_64-pc-windows-msvc" }
        : null;
  if (target === null) return [];

  const globalRoot = dirname(commandWrapper);
  const binaryTail = join("vendor", target.triple, "bin", "codex.exe");
  const candidates = [
    join(
      globalRoot,
      "node_modules",
      "@openai",
      "codex",
      "node_modules",
      "@openai",
      target.packageName,
      binaryTail,
    ),
    join(
      globalRoot,
      "node_modules",
      "@openai",
      target.packageName,
      binaryTail,
    ),
    join(globalRoot, "node_modules", "@openai", "codex", binaryTail),
  ];
  const matches: string[] = [];
  for (const candidate of candidates) {
    if (await isFile(candidate, "codex.exe")) matches.push(resolvePath(candidate));
  }
  return matches;
}

async function isTrustedWindowsCodex(path: string): Promise<boolean> {
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  if (!isAbsolute(systemRoot)) return false;
  const powershell = join(
    systemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  if (!(await isFile(powershell, "powershell.exe"))) return false;

  const script = [
    "$signature = Get-AuthenticodeSignature -LiteralPath $env:CODEX_USAGE_BINARY_TO_VERIFY",
    "$subject = if ($null -eq $signature.SignerCertificate) { '' } else { [string]$signature.SignerCertificate.Subject }",
    "[PSCustomObject]@{ Status = [string]$signature.Status; Subject = $subject } | ConvertTo-Json -Compress",
  ].join("; ");
  const output = await execFileText(
    powershell,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    10_000,
    { CODEX_USAGE_BINARY_TO_VERIFY: path },
  );
  try {
    const result = JSON.parse(output) as { Status?: unknown; Subject?: unknown };
    return result.Status === "Valid" &&
      typeof result.Subject === "string" &&
      isOpenAiSignerSubject(result.Subject);
  } catch {
    return false;
  }
}

export function isOpenAiSignerSubject(subject: string): boolean {
  const commonName = /(?:^|,\s*)CN="OpenAI OpCo, LLC"(?=,\s*|$)/u;
  const organization = /(?:^|,\s*)O="OpenAI OpCo, LLC"(?=,\s*|$)/u;
  return commonName.test(subject) && organization.test(subject);
}

async function isFile(path: string, expectedBasename: string): Promise<boolean> {
  if (!isAbsolute(path)) return false;
  if (basename(path).toLowerCase() !== expectedBasename.toLowerCase()) return false;
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function isExecutableFile(
  path: string,
  expectedBasename: string,
): Promise<boolean> {
  if (!(await isFile(path, expectedBasename))) return false;
  try {
    await access(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function isAllowedRequestMethod(method: string): method is AllowedRequestMethod {
  return ALLOWED_REQUEST_METHODS.has(method);
}

export function buildSafeChildEnvironment(
  source: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  // Build from a narrow allowlist so unrelated host secrets (GitHub tokens,
  // cloud credentials, proxy passwords, etc.) never enter the helper child.
  // These values are limited to executable discovery, Codex's local data
  // locations, temporary storage, and locale/time formatting.
  const environment: NodeJS.ProcessEnv = {};
  for (const key of SAFE_CHILD_ENVIRONMENT_KEYS) {
    const value = source[key];
    if (value !== undefined) environment[key] = value;
  }
  return environment;
}

function safeChildEnvironment(): NodeJS.ProcessEnv {
  return buildSafeChildEnvironment(process.env);
}

function asRecord(value: unknown): JsonRecord | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonRecord;
}
