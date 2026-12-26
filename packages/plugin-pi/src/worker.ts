#!/usr/bin/env node
/**
 * Isolated Pi role worker. This is the only process that creates a Pi SDK
 * AgentSession. It receives only a run request and host-provided tool specs over
 * JSONL; it gets no database handle and no automatic Pi extension/skill/MCP
 * discovery. Planner and wrap-up runs only see host custom tools. Worker callers
 * may explicitly enable Pi built-in tools; those calls pass through the
 * first-party `tool_call`/`tool_result` gateway extension and host approval.
 * OS/network isolation of the process itself is a later sandbox milestone.
 */
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ModelRuntime,
  SessionManager,
  SettingsManager,
  createEventBus,
  createAgentSession,
  createExtensionRuntime,
  type AgentSession,
  type Extension,
  type ExtensionAPI,
  type ExtensionRuntime,
  type ResourceLoader,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { TSchema } from 'typebox';
import type {
  AgentRunEvent,
  AgentRunRequest,
  AgentRunResult,
  AgentToolResult,
  ChatRuntimeEvent,
  JsonObject,
} from '@screwllum/core';
import {
  AGENT_RPC_PROTOCOL_VERSION,
  parseParentToWorker,
  type ParentBuiltinDecision,
  type ParentBuiltinResult,
  type ParentToWorker,
  type WorkerToParent,
} from './rpc.js';

const PI_BUILTIN_TOOL_NAMES = [
  'read',
  'bash',
  'edit',
  'write',
  'grep',
  'find',
  'ls',
  ...(process.platform === 'win32' ? ['powershell'] : []),
];

function readPiVersion(): string {
  try {
    const entryUrl = import.meta.resolve('@earendil-works/pi-coding-agent');
    const manifestPath = fileURLToPath(new URL('../package.json', entryUrl));
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version?: string };
    return manifest.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

function writeMessage(message: WorkerToParent, onWritten?: () => void): void {
  process.stdout.write(`${JSON.stringify(message)}\n`, onWritten);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface GatewayExtensionState {
  extensions: Extension[];
  runtime: ExtensionRuntime;
}

function makeResourceLoader(
  systemPrompt: string,
  extensionState: GatewayExtensionState = {
    extensions: [],
    runtime: createExtensionRuntime(),
  },
): ResourceLoader {
  return {
    getExtensions: () => ({
      extensions: extensionState.extensions,
      errors: [],
      runtime: extensionState.runtime,
    }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => systemPrompt,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
}

let session: AgentSession | undefined;
let modelRuntime: ModelRuntime | undefined;
let cancelRequested = false;
let resultSent = false;
let runStarted = false;
let activePiSessionFile: string | undefined;
const pendingToolResults = new Map<string, (result: AgentToolResult) => void>();
const pendingBuiltinDecisions = new Map<string, (decision: { allow: boolean; reason?: string }) => void>();
const pendingBuiltinResults = new Map<string, (result: { appendText?: string }) => void>();

function finish(result: AgentRunResult): void {
  if (resultSent) return;
  resultSent = true;
  try {
    session?.dispose();
  } catch {
    // Best effort; the process is about to exit.
  }
  const runtime = modelRuntime;
  modelRuntime = undefined;
  const exit = () => process.exit(0);
  void Promise.resolve(runtime?.dispose()).catch(() => {}).finally(() => {
    const finalResult =
      activePiSessionFile === undefined
        ? result
        : { ...result, piSessionFile: activePiSessionFile };
    writeMessage(
      {
        type: 'result',
        protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
        result: finalResult,
      },
      exit,
    );
  });
}

function emitChatEvent(event: ChatRuntimeEvent): void {
  if (resultSent) return;
  writeMessage({
    type: 'chat.event',
    protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
    event,
  });
}

function emitEvent(event: AgentRunEvent): void {
  if (resultSent) return;
  writeMessage({
    type: 'event',
    protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
    event,
  });
}

function resolvePendingTool(requestId: string, result: AgentToolResult): void {
  const resolve = pendingToolResults.get(requestId);
  if (resolve === undefined) return;
  pendingToolResults.delete(requestId);
  resolve(result);
}

function cancelAllPendingTools(): void {
  for (const [requestId] of [...pendingToolResults]) {
    resolvePendingTool(requestId, {
      content: 'Tool call cancelled because the run was cancelled.',
      isError: true,
    });
  }
  for (const resolve of pendingBuiltinDecisions.values()) {
    resolve({ allow: false, reason: 'Tool call cancelled because the run was cancelled.' });
  }
  pendingBuiltinDecisions.clear();
  for (const resolve of pendingBuiltinResults.values()) resolve({});
  pendingBuiltinResults.clear();
}

function requestBuiltinDecision(
  callId: string,
  toolName: string,
  input: JsonObject,
): Promise<{ allow: boolean; reason?: string }> {
  const requestId = randomUUID();
  return new Promise((resolve) => {
    pendingBuiltinDecisions.set(requestId, resolve);
    writeMessage({
      type: 'builtin.before',
      protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
      requestId,
      callId,
      toolName,
      input,
      cwd: process.cwd(),
    });
  });
}

function notifyBuiltinResult(
  callId: string,
  toolName: string,
  input: JsonObject,
  result: AgentToolResult,
): Promise<{ appendText?: string }> {
  const requestId = randomUUID();
  return new Promise((resolve) => {
    pendingBuiltinResults.set(requestId, resolve);
    writeMessage({
      type: 'builtin.after',
      protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
      requestId,
      callId,
      toolName,
      input,
      result,
      cwd: process.cwd(),
    });
  });
}

interface ExtensionLoaderModule {
  loadExtensionFromFactory(
    factory: (pi: ExtensionAPI) => void | Promise<void>,
    cwd: string,
    eventBus: ReturnType<typeof createEventBus>,
    runtime: ExtensionRuntime,
    extensionPath?: string,
  ): Promise<Extension>;
}

async function createGatewayExtensionState(
  cwd: string,
  customToolNames: Set<string>,
  enabled: boolean,
): Promise<GatewayExtensionState> {
  const runtime = createExtensionRuntime();
  if (!enabled) return { extensions: [], runtime };

  // Pi's top-level package does not re-export loadExtensionFromFactory; resolve
  // the pinned SDK's sibling module so we can load our first-party inline
  // extension without enabling Pi's filesystem extension discovery.
  const packageEntry = import.meta.resolve('@earendil-works/pi-coding-agent');
  const loader = (await import(
    new URL('./core/extensions/loader.js', packageEntry).href
  )) as unknown as ExtensionLoaderModule;

  const factory = (pi: ExtensionAPI): void => {
    pi.on('tool_call', async (event) => {
      if (customToolNames.has(event.toolName)) return;
      const decision = await requestBuiltinDecision(
        event.toolCallId,
        event.toolName,
        event.input as unknown as JsonObject,
      );
      if (decision.allow === true) return;
      return {
        block: true,
        reason: decision.reason ?? 'Blocked by Screwllum ToolGateway',
      };
    });
    pi.on('tool_result', async (event) => {
      if (customToolNames.has(event.toolName)) return;
      const text = event.content
        .filter((block): block is Extract<(typeof event.content)[number], { type: 'text' }> =>
          block.type === 'text',
        )
        .map((block) => block.text)
        .join('\n');
      const ack = await notifyBuiltinResult(
        event.toolCallId,
        event.toolName,
        event.input as unknown as JsonObject,
        { content: text, isError: event.isError },
      );
      if (ack.appendText === undefined) return;
      return {
        content: [...event.content, { type: 'text' as const, text: ack.appendText }],
      };
    });
  };

  const extension = await loader.loadExtensionFromFactory(
    factory,
    cwd,
    createEventBus(),
    runtime,
    'screwllum-gateway',
  );
  return { extensions: [extension], runtime };
}

async function startRun(message: Extract<ParentToWorker, { type: 'run.start' }>): Promise<void> {
  const { request, runtime } = message;
  const chat = message.chat;
  const cwd = process.cwd();
  const agentDir = runtime.agentDir;

  const runtimeInstance = await ModelRuntime.create({
    authPath: join(agentDir, 'auth.json'),
    modelsPath: join(agentDir, 'models.json'),
    allowModelNetwork: false,
  });
  modelRuntime = runtimeInstance;

  const model = runtimeInstance.getModel(runtime.provider, runtime.model);
  if (model === undefined) {
    throw new Error(
      `Model "${runtime.provider}/${runtime.model}" was not found in ${join(agentDir, 'models.json')}.`,
    );
  }

  const customTools: ToolDefinition[] = request.tools.map((spec) => ({
    name: spec.name,
    label: spec.label ?? spec.name,
    description: spec.description,
    parameters: spec.parameters as unknown as TSchema,
    execute: async (toolCallId, params, signal) => {
      const requestId = randomUUID();
      emitEvent({
        type: 'activity',
        at: new Date().toISOString(),
        message: `pi.tool_call:${spec.name}`,
      });
      const result = await new Promise<AgentToolResult>((resolve) => {
        pendingToolResults.set(requestId, resolve);
        const onAbort = (): void => {
          resolvePendingTool(requestId, {
            content: `Tool "${spec.name}" was cancelled.`,
            isError: true,
          });
        };
        if (signal?.aborted === true) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
        writeMessage({
          type: 'tool.call',
          protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
          requestId,
          callId: toolCallId,
          name: spec.name,
          arguments: params as unknown as JsonObject,
        });
      });

      return {
        content: [{ type: 'text', text: result.content }],
        details: result.details ?? {},
        ...(result.isError === true ? { isError: true } : {}),
      };
    },
  }));

  const customToolNames = new Set(request.tools.map((tool) => tool.name));
  const builtinToolsEnabled = chat === undefined && request.builtinTools === true;
  const gatewayExtensionState = await createGatewayExtensionState(
    cwd,
    customToolNames,
    builtinToolsEnabled,
  );

  let sessionManager;
  if (chat !== undefined) {
    mkdirSync(chat.sessionDir, { recursive: true });
    sessionManager =
      chat.piSessionFile !== undefined && existsSync(chat.piSessionFile)
        ? SessionManager.open(chat.piSessionFile, chat.sessionDir, cwd)
        : SessionManager.create(cwd, chat.sessionDir, { id: chat.sessionId });
  } else {
    sessionManager = SessionManager.inMemory(cwd);
  }

  const { session: createdSession } = await createAgentSession({
    cwd,
    agentDir,
    model,
    modelRuntime: runtimeInstance,
    thinkingLevel: runtime.thinkingLevel,
    resourceLoader: makeResourceLoader(
      request.systemPrompt ?? 'You are a role inside Screwllum. Follow the run request.',
      gatewayExtensionState,
    ),
    sessionManager,
    settingsManager: SettingsManager.inMemory({ compaction: { enabled: false } }),
    customTools,
    ...(builtinToolsEnabled
      ? { tools: [...PI_BUILTIN_TOOL_NAMES, ...customToolNames] }
      : { tools: request.tools.map((tool) => tool.name), noTools: 'builtin' as const }),
  });
  session = createdSession;
  activePiSessionFile = chat === undefined ? undefined : sessionManager.getSessionFile();

  if (cancelRequested) {
    session.abort().catch(() => {});
    finish({
      runId: request.runId,
      status: 'cancelled',
      error: 'cancelled',
    });
    return;
  }

  session.subscribe((event) => {
    if (chat !== undefined) {
      const streamed = event as {
        type: string;
        message?: { role?: string; content?: Array<{ type?: string; text?: string }> };
        assistantMessageEvent?: { type?: string; delta?: string };
      };
      if (streamed.type === 'message_update' && streamed.message?.role === 'assistant') {
        const update = streamed.assistantMessageEvent;
        if (
          update?.type === 'text_delta' &&
          typeof update.delta === 'string' &&
          update.delta !== ''
        ) {
          emitChatEvent({ type: 'assistant.delta', text: update.delta });
        }
      } else if (streamed.type === 'message_end' && streamed.message?.role === 'assistant') {
        const text = (streamed.message.content ?? [])
          .filter((block) => block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text ?? '')
          .join('');
        if (text.trim() !== '') emitChatEvent({ type: 'assistant.message', text });
      }
    }
    if (event.type === 'tool_execution_end' && event.isError) {
      emitEvent({
        type: 'activity',
        at: new Date().toISOString(),
        message: `pi.tool_error:${event.toolName}`,
      });
    }
  });

  try {
    await session.prompt(request.prompt);
    finish({
      runId: request.runId,
      status: cancelRequested ? 'cancelled' : 'completed',
      summary: cancelRequested ? undefined : session.getLastAssistantText()?.slice(0, 8_000),
      ...(cancelRequested ? { error: 'cancelled' } : {}),
    });
  } catch (error) {
    finish({
      runId: request.runId,
      status: cancelRequested ? 'cancelled' : 'failed',
      error: errorMessage(error),
    });
  }
}

async function handleMessage(message: ParentToWorker): Promise<void> {
  switch (message.type) {
    case 'run.start':
      if (runStarted) return;
      runStarted = true;
      try {
        await startRun(message);
      } catch (error) {
        finish({
          runId: message.request.runId,
          status: 'failed',
          error: errorMessage(error),
        });
      }
      return;
    case 'tool.result':
      resolvePendingTool(message.requestId, message.result);
      return;
    case 'builtin.decision': {
      const resolve = pendingBuiltinDecisions.get(message.requestId);
      if (resolve !== undefined) {
        pendingBuiltinDecisions.delete(message.requestId);
        resolve(
          message.allow
            ? { allow: true }
            : { allow: false, ...(message.reason === undefined ? {} : { reason: message.reason }) },
        );
      }
      return;
    }
    case 'builtin.result': {
      const resolve = pendingBuiltinResults.get(message.requestId);
      if (resolve !== undefined) {
        pendingBuiltinResults.delete(message.requestId);
        resolve(message.appendText === undefined ? {} : { appendText: message.appendText });
      }
      return;
    }
    case 'run.cancel':
      cancelRequested = true;
      cancelAllPendingTools();
      if (session !== undefined) {
        session.abort().catch(() => {});
      }
      return;
    case 'shutdown':
      if (!resultSent) {
        finish({
          runId: 'shutdown',
          status: 'cancelled',
          error: 'worker shutdown requested by host',
        });
      }
      return;
  }
}

const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });

reader.on('line', (line) => {
  if (!line.trim()) return;
  const message = parseParentToWorker(line);
  if (message === undefined) return;
  void handleMessage(message);
});

reader.on('close', () => {
  if (!resultSent) process.exit(0);
});

writeMessage({
  type: 'ready',
  protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
  runtime: 'pi',
  version: readPiVersion(),
  pid: process.pid,
});
