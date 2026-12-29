import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import {
  createPushStream,
  type ChatAgentRuntime,
  type ChatRuntimeEvent,
  type ChatTurnHandle,
  type ChatTurnRequest,
  type ChatTurnResult,
  type AgentRunEvent,
  type AgentRunOptions,
  type AgentRunHandle,
  type AgentRunRequest,
  type AgentRunResult,
  type AgentRuntime,
  type AgentRuntimeProbe,
  type AgentToolHandler,
  type AgentToolResult,
  type JsonObject,
} from '@screwllum/core';
import {
  AGENT_RPC_PROTOCOL_VERSION,
  parseWorkerToParent,
  type ChatRpcConfig,
  type ParentToWorker,
  type PiThinkingLevel,
  type WorkerToParent,
} from './rpc.js';
import { PiChatRuntimeService } from './chat.js';

export { PiChatRuntimeService } from './chat.js';

export {
  AGENT_RPC_PROTOCOL_VERSION,
  parseParentToWorker,
  parseWorkerToParent,
} from './rpc.js';

export interface PiPluginConfig {
  /** Directory containing Pi's models.json (and optional auth.json). */
  agentDir: string;
  /** Default "provider/model" selector when a run does not name one. */
  defaultModel: string;
  /** How long to wait for the worker process to announce readiness. */
  startupTimeoutMs: number;
  /** Grace period before a cancelled or finished worker is killed. */
  cancelGraceMs: number;
  /** Worker entry to spawn. Usually the built dist/src/worker.js beside this file. */
  workerEntryPath: string;
  /** Pi thinking level passed to createAgentSession. */
  thinkingLevel: PiThinkingLevel;
  /** Host environment variable names explicitly exposed to Pi worker processes. */
  workerEnvAllowlist?: string[];
}

export const PiPluginConfigSchema = Schema.object({
  agentDir: Schema.string().required(),
  defaultModel: Schema.string().default(''),
  startupTimeoutMs: Schema.number().default(10_000),
  cancelGraceMs: Schema.number().default(2_000),
  workerEntryPath: Schema.string().required(),
  thinkingLevel: Schema.string().default('off'),
  workerEnvAllowlist: Schema.array(Schema.string()).default([]),
});

export function defaultWorkerEntryPath(): string {
  return fileURLToPath(new URL('./worker.js', import.meta.url));
}

export function defaultPiPluginConfig(
  agentDir = join(homedir(), '.screwllum', 'pi'),
): PiPluginConfig {
  return {
    agentDir,
    defaultModel: '',
    startupTimeoutMs: 10_000,
    cancelGraceMs: 2_000,
    workerEntryPath: defaultWorkerEntryPath(),
    thinkingLevel: 'off',
    workerEnvAllowlist: [],
  };
}

function readPiVersion(): string | undefined {
  try {
    const entryUrl = import.meta.resolve('@earendil-works/pi-coding-agent');
    const manifestPath = fileURLToPath(new URL('../package.json', entryUrl));
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version?: string };
    return manifest.version;
  } catch {
    return undefined;
  }
}

function workerInheritedEnv(allowlist: readonly string[] | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of allowlist ?? []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
    const value = process.env[name];
    if (value !== undefined) result[name] = value;
  }
  // Windows PowerShell may hang resolving built-in cmdlets in the minimal worker
  // environment. Supply machine module directories only, unless explicitly overridden.
  if (process.platform === 'win32' && process.env.SYSTEMROOT && process.env.ProgramFiles &&
      !Object.keys(result).some((key) => key.toUpperCase() === 'PSMODULEPATH')) {
    result.PSModulePath = [
      join(process.env.SYSTEMROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules'),
      join(process.env.ProgramFiles, 'WindowsPowerShell', 'Modules'),
    ].join(';');
  }
  return result;
}

function splitModelSelector(selector: string): { provider: string; model: string } | undefined {
  const trimmed = selector.trim();
  const slash = trimmed.indexOf('/');
  if (slash <= 0 || slash === trimmed.length - 1) return undefined;
  return { provider: trimmed.slice(0, slash), model: trimmed.slice(slash + 1) };
}

function validateRunRequest(request: AgentRunRequest): void {
  if (!request.runId.trim()) throw new Error('runId must not be empty');
  if (!request.role.trim()) throw new Error('role must not be empty');
  if (!request.prompt.trim()) throw new Error('prompt must not be empty');
  const names = new Set<string>();
  for (const tool of request.tools) {
    if (!/^[A-Za-z0-9_-]+$/.test(tool.name)) {
      throw new Error(`Invalid tool name: ${tool.name}`);
    }
    if (names.has(tool.name)) throw new Error(`Duplicate tool name: ${tool.name}`);
    names.add(tool.name);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeToolResult(value: AgentToolResult): AgentToolResult {
  const content = typeof value?.content === 'string' ? value.content : String(value?.content ?? '');
  const result: AgentToolResult = { content };
  if (value?.isError === true) result.isError = true;
  if (value?.details !== undefined) result.details = value.details;
  return result;
}

interface RunControl {
  readonly runId: string;
  readonly completed: Promise<AgentRunResult>;
  cancel(reason?: string): Promise<void>;
}

interface InternalRunOptions extends AgentRunOptions {
  chat?: ChatRpcConfig;
  onChatEvent?: (event: ChatRuntimeEvent) => void;
}

export class PiRuntimeService extends Service implements AgentRuntime {
  private readonly active = new Set<RunControl>();
  private closed = false;
  private readonly piVersion: string | undefined;

  constructor(
    ctx: Context,
    private readonly config: PiPluginConfig,
  ) {
    super(ctx, 'screwPi');
    this.piVersion = readPiVersion();
  }

  async probe(): Promise<AgentRuntimeProbe> {
    if (this.closed) {
      return { runtime: 'pi', available: false, detail: 'Pi runtime plugin is closed' };
    }
    if (!existsSync(this.config.workerEntryPath)) {
      return {
        runtime: 'pi',
        available: false,
        detail: `Worker entry not found: ${this.config.workerEntryPath}`,
      };
    }
    if (this.piVersion === undefined) {
      return {
        runtime: 'pi',
        available: false,
        detail: 'Cannot resolve @earendil-works/pi-coding-agent version',
      };
    }
    return {
      runtime: 'pi',
      available: true,
      version: this.piVersion,
      detail: 'Worker entry and Pi SDK are available.',
    };
  }

  /** Diagnostic accessor; only counts live runs for this runtime instance. */
  get activeCount(): number {
    return this.active.size;
  }

  run(
    request: AgentRunRequest,
    handler: AgentToolHandler,
    options?: AgentRunOptions,
  ): AgentRunHandle {
    return this.runInternal(request, handler, options ?? {});
  }

  runChatTurn(
    request: ChatTurnRequest,
    handler: AgentToolHandler,
    options: { signal?: AbortSignal; onEvent?: (event: ChatRuntimeEvent) => void } = {},
  ): ChatTurnHandle {
    // Create the session directory before the worker starts. A turn can be
    // aborted before the child process reaches its own mkdir, and callers may
    // point sessionDir at a path that does not exist yet.
    mkdirSync(request.sessionDir, { recursive: true });
    const runRequest: AgentRunRequest = {
      runId: `chat:${request.sessionId}:${request.turnId}`,
      role: 'operator',
      prompt: request.prompt,
      systemPrompt: request.systemPrompt,
      tools: request.tools,
      ...(request.model === undefined ? {} : { model: request.model }),
    };
    const handle = this.runInternal(runRequest, handler, {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.onEvent === undefined ? {} : { onChatEvent: options.onEvent }),
      chat: {
        sessionId: request.sessionId,
        sessionDir: request.sessionDir,
        ...(request.piSessionFile === undefined
          ? {}
          : { piSessionFile: request.piSessionFile }),
      },
    });
    return {
      completed: handle.completed as Promise<ChatTurnResult>,
      abort: async (reason?: string): Promise<void> => {
        await handle.cancel(reason);
      },
    };
  }

  private runInternal(
    request: AgentRunRequest,
    handler: AgentToolHandler,
    options: InternalRunOptions,
  ): AgentRunHandle {
    if (this.closed) throw new Error('Pi runtime plugin is closed');
    validateRunRequest(request);
    if (this.findRun(request.runId) !== undefined) {
      throw new Error(`A run with id "${request.runId}" is already active`);
    }

    const selector = (request.model ?? this.config.defaultModel).trim();
    const modelRef = splitModelSelector(selector);
    if (modelRef === undefined) {
      throw new Error(
        `No valid model configured. Set request.model or plugin Config.defaultModel to "provider/model".`,
      );
    }

    const events = createPushStream<AgentRunEvent>();
    const toolCache = new Map<string, Promise<AgentToolResult>>();
    const abortController = new AbortController();
    let child: ChildProcessWithoutNullStreams | undefined;
    let reader: Interface | undefined;
    let scratchDir = '';
    let startupTimer: NodeJS.Timeout | undefined;
    let terminationTimer: NodeJS.Timeout | undefined;
    let settled = false;
    let cancelRequested = false;
    let pendingResult: AgentRunResult | undefined;
    let protocolError: string | undefined;
    let stderrTail = '';
    let resolveCompleted: (result: AgentRunResult) => void = () => {};
    let control: RunControl | undefined;

    const completed = new Promise<AgentRunResult>((resolve) => {
      resolveCompleted = resolve;
    });

    const clearTimers = (): void => {
      if (startupTimer !== undefined) clearTimeout(startupTimer);
      if (terminationTimer !== undefined) clearTimeout(terminationTimer);
      startupTimer = undefined;
      terminationTimer = undefined;
    };

    const send = (message: ParentToWorker): void => {
      if (child === undefined || child.stdin.destroyed || child.exitCode !== null) return;
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      } catch {
        // The close handler turns an interrupted pipe into a failed run.
      }
    };

    const killSoon = (): void => {
      if (child === undefined || child.exitCode !== null) return;
      if (terminationTimer === undefined) {
        terminationTimer = setTimeout(() => {
          try {
            child?.kill('SIGKILL');
          } catch {
            // Already gone.
          }
        }, this.config.cancelGraceMs);
        terminationTimer.unref();
      }
    };

    const cleanup = (): void => {
      clearTimers();
      reader?.close();
      reader = undefined;
      abortController.abort();
      if (scratchDir) {
        try {
          rmSync(scratchDir, { recursive: true, force: true });
        } catch {
          // Scratch cleanup is best effort; the OS temp cleaner covers the rest.
        }
      }
    };

    const finalize = (result: AgentRunResult): void => {
      if (settled) return;
      settled = true;
      events.close();
      if (control !== undefined) this.active.delete(control);
      cleanup();
      resolveCompleted(result);
    };

    const requestCancel = (reason?: string): void => {
      if (settled) return;
      cancelRequested = true;
      abortController.abort(reason);
      send({
        type: 'run.cancel',
        protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
        ...(reason === undefined ? {} : { reason }),
      });
      killSoon();
    };

    const failAndKill = (message: string): void => {
      if (settled) return;
      protocolError ??= message;
      pendingResult ??= {
        runId: request.runId,
        status: cancelRequested ? 'cancelled' : 'failed',
        error: message,
      };
      try {
        child?.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    };

    const callTool = (
      requestId: string,
      callId: string,
      name: string,
      args: JsonObject,
    ): void => {
      let resultPromise = toolCache.get(callId);
      if (resultPromise === undefined) {
        resultPromise = Promise.resolve()
          .then(() => handler({ callId, name, arguments: args }, abortController.signal))
          .then(normalizeToolResult)
          .catch((error: unknown) => ({
            content: `Tool "${name}" failed in the host: ${errorMessage(error)}`,
            isError: true,
          }));
        toolCache.set(callId, resultPromise);
      }
      void resultPromise.then((result) => {
        send({
          type: 'tool.result',
          protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
          requestId,
          callId,
          result,
        });
      });
    };

    const callBuiltinBefore = (
      message: Extract<WorkerToParent, { type: 'builtin.before' }>,
    ): void => {
      void (async () => {
        let allow = false;
        let reason = 'Builtin tool gate is not configured.';
        try {
          if (options?.builtinToolGate !== undefined) {
            const decision = await options.builtinToolGate.before(
              { callId: message.callId, name: message.toolName, arguments: message.input },
              { cwd: message.cwd },
              abortController.signal,
            );
            allow = decision.allow === true;
            if (decision.reason !== undefined) reason = decision.reason;
          }
        } catch (error) {
          allow = false;
          reason = errorMessage(error);
        }
        if (settled) return;
        send({
          type: 'builtin.decision',
          protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
          requestId: message.requestId,
          allow,
          ...(allow ? {} : { reason }),
        });
      })();
    };

    const callBuiltinAfter = (
      message: Extract<WorkerToParent, { type: 'builtin.after' }>,
    ): void => {
      void (async () => {
        let appendText: string | undefined;
        try {
          if (options?.builtinToolGate !== undefined) {
            const outcome = await options.builtinToolGate.after(
              { callId: message.callId, name: message.toolName, arguments: message.input },
              message.result,
              { cwd: message.cwd },
              abortController.signal,
            );
            appendText = outcome?.appendText;
          }
        } catch {
          appendText = undefined;
        }
        if (settled) return;
        send({
          type: 'builtin.result',
          protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
          requestId: message.requestId,
          ...(appendText === undefined ? {} : { appendText }),
        });
      })();
    };

    const onMessage = (message: WorkerToParent): void => {
      if (message.type === 'ready') {
        if (startupTimer !== undefined) clearTimeout(startupTimer);
        startupTimer = undefined;
        send({
          type: 'run.start',
          protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
          request,
          ...(options.chat === undefined ? {} : { chat: options.chat }),
          runtime: {
            agentDir: this.config.agentDir,
            provider: modelRef.provider,
            model: modelRef.model,
            thinkingLevel: this.config.thinkingLevel,
          },
        });
        return;
      }
      if (message.type === 'tool.call') {
        callTool(message.requestId, message.callId, message.name, message.arguments);
        return;
      }
      if (message.type === 'builtin.before') {
        callBuiltinBefore(message);
        return;
      }
      if (message.type === 'builtin.after') {
        callBuiltinAfter(message);
        return;
      }
      if (message.type === 'event') {
        events.push(message.event);
        return;
      }
      if (message.type === 'chat.event') {
        options.onChatEvent?.(message.event);
        return;
      }
      if (message.type === 'result') {
        pendingResult = message.result;
        try {
          child?.stdin.end();
        } catch {
          // The worker is expected to exit after reporting its result.
        }
        killSoon();
      }
    };

    control = {
      runId: request.runId,
      completed,
      cancel: async (reason?: string): Promise<void> => {
        requestCancel(reason);
      },
    };
    this.active.add(control);
    const handle: AgentRunHandle = {
      runId: request.runId,
      events,
      completed,
      cancel: control.cancel,
    };

    try {
      scratchDir = mkdtempSync(join(tmpdir(), 'screwllum-pi-'));
      const stagedNames = new Set<string>();
      for (const inputFile of request.inputFiles ?? []) {
        const base = basename(inputFile.name)
          .replace(/[^A-Za-z0-9._ -]/g, '_')
          .replace(/^\.+/, '') || 'input';
        let name = base;
        let suffix = 1;
        while (stagedNames.has(name)) {
          suffix += 1;
          name = `${base}-${suffix}`;
        }
        stagedNames.add(name);
        copyFileSync(inputFile.path, join(scratchDir, name));
      }
      child = spawn(process.execPath, [this.config.workerEntryPath], {
        cwd: scratchDir,
        env: {
          ...workerInheritedEnv(this.config.workerEnvAllowlist),
          PATH: process.env.PATH ?? '',
          HOME: scratchDir,
          TMPDIR: tmpdir(),
          NODE_NO_WARNINGS: '1',
          ...(process.platform === 'win32' && process.env.SYSTEMROOT
            ? { SYSTEMROOT: process.env.SYSTEMROOT }
            : {}),
        },
        // Only the launcher owns a console. Chat and task runs communicate over pipes.
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      }) as ChildProcessWithoutNullStreams;

      reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
      reader.on('line', (line) => {
        if (settled) return;
        const message = parseWorkerToParent(line);
        if (message === undefined) {
          failAndKill(`Invalid worker RPC message: ${line.slice(0, 200)}`);
          return;
        }
        onMessage(message);
      });
      child.stderr.on('data', (chunk: Buffer | string) => {
        stderrTail = `${stderrTail}${String(chunk)}`.slice(-4_096);
      });
      child.on('error', (error) => {
        failAndKill(`Pi worker process error: ${error.message}`);
      });
      child.on('close', (code, signal) => {
        if (settled) return;
        const fallback: AgentRunResult =
          pendingResult ??
          (protocolError !== undefined
            ? {
                runId: request.runId,
                status: cancelRequested ? 'cancelled' : 'failed',
                error: protocolError,
              }
            : cancelRequested
              ? { runId: request.runId, status: 'cancelled', error: 'cancelled' }
              : {
                  runId: request.runId,
                  status: 'failed',
                  error:
                    stderrTail.trim() ||
                    `Pi worker exited before reporting a result (code=${String(code)}, signal=${String(signal)}).`,
                });
        finalize(fallback);
      });

      startupTimer = setTimeout(() => {
        failAndKill(`Pi worker did not become ready within ${this.config.startupTimeoutMs}ms`);
      }, this.config.startupTimeoutMs);
      startupTimer.unref();

      if (options?.signal?.aborted) {
        requestCancel('run request was already aborted');
      } else {
        options?.signal?.addEventListener('abort', () => requestCancel('aborted'), { once: true });
      }
    } catch (error) {
      // Spawn failed synchronously; settle through the same finalize path.
      finalize({
        runId: request.runId,
        status: 'failed',
        error: `Failed to start Pi worker: ${errorMessage(error)}`,
      });
    }

    return handle;
  }

  private findRun(runId: string): RunControl | undefined {
    for (const run of this.active) {
      if (run.runId === runId) return run;
    }
    return undefined;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const run of [...this.active]) {
      await run.cancel('Pi runtime plugin is closing');
    }
    await Promise.allSettled([...this.active].map((run) => run.completed));
  }
}

export const PiPlugin: Plugin.Object<PiPluginConfig> = {
  name: 'screw-pi',
  // Schemastery implements Standard Schema at runtime; its static generic
  // defaults make the output optional while our apply signature supplies the
  // resolved required fields, so bridge that declaration at this boundary.
  Config: PiPluginConfigSchema as unknown as Plugin.Object<PiPluginConfig>['Config'],
  apply(ctx: Context, config: PiPluginConfig): void {
    const runtime = new PiRuntimeService(ctx, config);
    new PiChatRuntimeService(ctx, runtime);
    ctx.effect(() => () => runtime.close());
  },
};

export default PiPlugin;
