import { readModelConfig, writeModelConfig } from './model-config-file.js';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type {} from './contracts.js';
import { WebApplicationError, webIdempotencyConflict, webNotFound, webValidationFailed } from './web-errors.js';
import { webRequestHash } from './web-batch-b.js';

export const WEB_DEFAULT_BUDGET = { workers: 3, turns: 15, calls: 70 } as const;

export interface ModelParametersView {
  temperature: number;
  maxTokens: number;
}

export interface ProviderModelView {
  modelId: string;
  name: string;
  remoteName: string;
  enabled: boolean;
}

export interface ProviderView {
  providerId: string;
  name: string;
  protocol: 'openai_compatible' | 'openai_responses' | 'anthropic_messages' | 'ollama';
  endpoint: string;
  credentialRef: string | null;
  enabled: boolean;
  models: ProviderModelView[];
}

export interface SettingsView {
  version: number;
  defaultsVersion: number;
  providers: ProviderView[];
  allocation: {
    mode: 'shared' | 'separate';
    assignment: { shared: string; pi: string; planner: string; worker: string };
    options: {
      shared: ModelParametersView;
      pi: ModelParametersView;
      planner: ModelParametersView;
      worker: ModelParametersView;
    };
  };
  defaults: { workers: number; turns: number; calls: number };
  preferences: {
    start: 'dash' | 'sessions' | 'tasks' | 'access' | 'reviews' | 'library' | 'issues' | 'wiki' | 'reports' | 'settings';
    motion: boolean;
    chatOpen: boolean;
    recents: boolean;
    shortcut: 'enter' | 'ctrl';
    notifyReview: boolean;
    notifyIssue: boolean;
    notifyExpiry: boolean;
    badge: boolean;
  };
  updatedAt: string;
}

export interface SettingsPluginConfig {
  modelsJsonPath?: string;
  defaultModel?: string;
  defaults?: { workers?: number; turns?: number; calls?: number };
}

export interface ResolvedConfigView {
  defaultsVersion: number;
  modelSnapshots: Array<{
    providerId: string;
    modelId: string;
    providerName: string;
    modelName: string;
  }>;
  source: 'inherited' | 'custom';
  models: { pi: string; planner: string; worker: string };
  parameters: {
    pi: ModelParametersView;
    planner: ModelParametersView;
    worker: ModelParametersView;
  };
  budget: { workers: number; turns: number; calls: number };
  unavailableModelIds: string[];
}

type ModelRole = keyof ResolvedConfigView['models'];

function assignedKey({ allocation }: SettingsView, role: ModelRole): string {
  return allocation.assignment[allocation.mode === 'shared' ? 'shared' : role];
}

export const SettingsPluginConfigSchema = Schema.object({
  modelsJsonPath: Schema.string(),
  defaultModel: Schema.string(),
  defaults: Schema.any(),
});

const DEFAULT_PARAMETERS: ModelParametersView = { temperature: 0.3, maxTokens: 4096 };
const DEFAULT_PREFERENCES: SettingsView['preferences'] = {
  start: 'dash',
  motion: true,
  chatOpen: true,
  recents: true,
  shortcut: 'enter',
  notifyReview: true,
  notifyIssue: true,
  notifyExpiry: true,
  badge: true,
};

interface PiModel {
  id?: unknown;
  name?: unknown;
  input?: unknown;
}

interface PiProvider {
  baseUrl?: unknown;
  api?: unknown;
  apiKey?: unknown;
  name?: unknown;
  models?: unknown;
}

function protocolToPi(value: ProviderView['protocol']): string {
  if (value === 'openai_responses') return 'openai-responses';
  if (value === 'anthropic_messages') return 'anthropic-messages';
  if (value === 'ollama') return 'ollama';
  return 'openai-completions';
}

function protocolOf(value: unknown): ProviderView['protocol'] {
  if (value === 'openai-responses') return 'openai_responses';
  if (value === 'anthropic-messages') return 'anthropic_messages';
  if (value === 'ollama') return 'ollama';
  return 'openai_compatible';
}

function boundedText(value: unknown, fallback: string, max: number): string {
  const text = typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
  return text.slice(0, max);
}

function validEndpoint(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const endpoint = value.trim().replace(/\/+$/, '');
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return undefined;
    return endpoint.slice(0, 512);
  } catch {
    return undefined;
  }
}

function readProviders(path: string | undefined): ProviderView[] {
  if (path === undefined) return [];
  let parsed: Record<string, unknown>;
  try {
    parsed = readModelConfig(path);
  } catch {
    return [];
  }
  const rawProviders = parsed.providers;
  if (rawProviders === null || typeof rawProviders !== 'object' || Array.isArray(rawProviders)) {
    return [];
  }
  const providers: ProviderView[] = [];
  for (const [rawId, rawProvider] of Object.entries(rawProviders as Record<string, unknown>)) {
    if (rawProvider === null || typeof rawProvider !== 'object' || Array.isArray(rawProvider)) continue;
    const provider = rawProvider as PiProvider;
    const endpoint = validEndpoint(provider.baseUrl);
    if (endpoint === undefined) continue;
    const rawModels = Array.isArray(provider.models) ? provider.models : [];
    const models: ProviderModelView[] = [];
    for (const rawModel of rawModels) {
      if (rawModel === null || typeof rawModel !== 'object' || Array.isArray(rawModel)) continue;
      const model = rawModel as PiModel;
      if (typeof model.id !== 'string' || model.id.trim() === '') continue;
      const id = model.id.trim();
      models.push({
        modelId: boundedText(id, id, 128),
        name: boundedText(model.name, id, 80),
        remoteName: boundedText(id, id, 128),
        enabled: true,
      });
    }
    if (models.length === 0) continue;
    const providerId = boundedText(rawId, 'provider', 128);
    providers.push({
      providerId,
      name: boundedText(provider.name, providerId, 80),
      protocol: protocolOf(provider.api),
      endpoint,
      credentialRef:
        typeof provider.apiKey === 'string' && provider.apiKey.trim() !== ''
          ? `pi:${providerId}`.slice(0, 128)
          : null,
      enabled: true,
      models,
    });
  }
  return providers;
}

function readMeta(db: Context['screwStore']['database'], key: string): string | undefined {
  const row = db.prepare('SELECT value FROM workspace_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

function writeMeta(db: Context['screwStore']['database'], key: string, value: string): void {
  db.prepare(
    `INSERT INTO workspace_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

/**
 * Read-only settings snapshot for the MVP. The source is the existing Pi model
 * catalog plus the Web defaults; no key material is ever returned.
 */
export class SettingsService extends Service {
  private readonly config: SettingsPluginConfig;

  constructor(private readonly host: Context, config: SettingsPluginConfig = {}) {
    super(host, 'screwSettings');
    this.config = config;
  }

  /** Global switch exposed by the dedicated settings endpoint. */
  autoApproveEnabled(): boolean {
    return readMeta(this.host.screwStore.database, 'auto_approve_enabled') === '1';
  }

  setAutoApprove(enabled: boolean): { autoApprove: boolean } {
    const db = this.host.screwStore.database;
    writeMeta(db, 'auto_approve_enabled', enabled ? '1' : '0');
    if (enabled) {
      const approvals = this.host.get('screwApprovals') as
        | {
            list(taskId?: string, status?: string): Array<{ id: string }>;
            approve(id: string, by: string, reason?: string): unknown;
          }
        | undefined;
      if (approvals !== undefined) {
        for (const approval of approvals.list(undefined, 'pending')) {
          try {
            approvals.approve(approval.id, 'settings-auto-approve', 'global auto-approval setting enabled');
          } catch {
            // An expired or concurrently decided approval is no longer pending.
          }
        }
      }
    }
    return { autoApprove: enabled };
  }

  snapshot(now: string = new Date().toISOString()): SettingsView {
    const persisted = readMeta(this.host.screwStore.database, 'settings_snapshot_json');
    if (persisted !== undefined) return JSON.parse(persisted) as SettingsView;
    const providers = readProviders(this.config.modelsJsonPath);
    const available = providers.flatMap((provider) =>
      provider.models
        .filter((model) => model.enabled)
        .map((model) => ({ key: `${provider.providerId}/${model.modelId}`, providerId: provider.providerId })),
    );
    const requested = this.config.defaultModel?.trim() ?? '';
    const selected =
      available.find((candidate) => candidate.key === requested)?.key ??
      available.find(
        (candidate) =>
          requested !== '' &&
          requested.startsWith(`${candidate.providerId}/`),
      )?.key ??
      available[0]?.key ??
      'unconfigured';
    const defaults = {
      workers: Math.max(1, Math.min(8, Math.trunc(this.config.defaults?.workers ?? WEB_DEFAULT_BUDGET.workers))),
      turns: Math.max(3, Math.min(1000, Math.trunc(this.config.defaults?.turns ?? WEB_DEFAULT_BUDGET.turns))),
      calls: Math.max(1, Math.min(10000, Math.trunc(this.config.defaults?.calls ?? WEB_DEFAULT_BUDGET.calls))),
    };
    const allocation = {
      mode: 'shared' as const,
      assignment: { shared: selected, pi: selected, planner: selected, worker: selected },
      options: {
        shared: { ...DEFAULT_PARAMETERS },
        pi: { ...DEFAULT_PARAMETERS },
        planner: { ...DEFAULT_PARAMETERS },
        worker: { ...DEFAULT_PARAMETERS },
      },
    };
    const preferences = { ...DEFAULT_PREFERENCES };
    const defaultsFingerprint = JSON.stringify({ defaults, allocation, providers });
    const settingsFingerprint = JSON.stringify({ defaultsFingerprint, preferences });
    return this.host.screwStore.transaction((db) => {
      let settingsVersion = Number(readMeta(db, 'settings_version') ?? 0);
      let defaultsVersion = Number(readMeta(db, 'defaults_version') ?? 0);
      const previousFingerprint = readMeta(db, 'settings_fingerprint');
      const previousDefaultsFingerprint = readMeta(db, 'defaults_fingerprint');
      let updatedAt = readMeta(db, 'settings_updated_at') ?? now;
      let changed = false;
      if (settingsVersion < 1) {
        settingsVersion = 1;
        changed = true;
      }
      if (defaultsVersion < 1) {
        defaultsVersion = 1;
        changed = true;
      }
      if (previousFingerprint !== settingsFingerprint) {
        if (previousFingerprint !== undefined) settingsVersion += 1;
        if (previousDefaultsFingerprint !== undefined && previousDefaultsFingerprint !== defaultsFingerprint) {
          defaultsVersion += 1;
        }
        writeMeta(db, 'settings_fingerprint', settingsFingerprint);
        writeMeta(db, 'defaults_fingerprint', defaultsFingerprint);
        updatedAt = now;
        writeMeta(db, 'settings_updated_at', updatedAt);
        changed = true;
      }
      if (previousDefaultsFingerprint === undefined) {
        writeMeta(db, 'defaults_fingerprint', defaultsFingerprint);
        changed = true;
      }
      if (changed) {
        writeMeta(db, 'settings_version', String(settingsVersion));
        writeMeta(db, 'defaults_version', String(defaultsVersion));
        writeMeta(db, 'settings_updated_at', updatedAt);
      }
      return {
        version: settingsVersion,
        defaultsVersion,
        providers,
        allocation,
        defaults,
        preferences,
        updatedAt,
      };
    });
  }

  setProviderCredential(
    providerId: string,
    apiKey: string,
    ifMatch: unknown,
    idempotencyKey: string,
  ): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) {
      throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    }
    if (apiKey.trim() === '') {
      throw webValidationFailed([{ field: 'apiKey', reason: 'API Key 不能为空' }]);
    }
    return this.mutateSettings(
      `PUT /api/settings/providers/${providerId}/credential|${idempotencyKey}`,
      webRequestHash({ expected, providerId, apiKey }),
      expected,
      false,
      (next) => {
        const provider = next.providers.find((item) => item.providerId === providerId);
        if (provider === undefined) throw webNotFound(`Provider not found: ${providerId}`);
        provider.credentialRef = `pi:${providerId}`;
      },
      { [providerId]: apiKey },
    );
  }

  setupStatusFrom(settings: SettingsView): {
    needsSetup: boolean; settingsVersion: number; defaultsVersion: number;
    providerCount: number; availableModelCount: number; defaults: SettingsView['defaults'];
    steps: Array<{ key: 'provider' | 'allocation'; title: string; done: boolean }>;
  } {
    const options = this.settingModelOptions(settings);
    const available = new Set(options.filter((item) => item.available).map((item) => item.key));
    const slots = settings.allocation.mode === 'shared'
      ? (['shared'] as const)
      : (['pi', 'planner', 'worker'] as const);
    const allocationDone = slots.every((slot) => available.has(settings.allocation.assignment[slot]));
    const providerDone = settings.providers.some((provider) => provider.enabled);
    return {
      needsSetup: !allocationDone,
      settingsVersion: settings.version,
      defaultsVersion: settings.defaultsVersion,
      providerCount: settings.providers.length,
      availableModelCount: options.filter((item) => item.available).length,
      defaults: { ...settings.defaults },
      steps: [
        { key: 'provider', title: '配置模型服务商', done: providerDone },
        { key: 'allocation', title: '分配任务模型', done: allocationDone },
      ],
    };
  }

  setupStatus(): ReturnType<SettingsService['setupStatusFrom']> {
    return this.setupStatusFrom(this.snapshot());
  }

  completeInitialSetup(
    input: { provider: any; allocation: any; defaults: any; preferences?: any; apiKey?: string },
    ifMatch: unknown,
    idempotencyKey: string,
  ): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) {
      throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    }
    return this.mutateSettings(
      `POST /api/setup/complete|${idempotencyKey}`,
      webRequestHash({ expected, input }),
      expected,
      true,
      (next) => {
        if (!this.setupStatusFrom(next).needsSetup) {
          throw new WebApplicationError(409, 'STATE_CHANGED', '初始化已完成，请使用系统设置修改配置');
        }
        const fields = this.validateProvider(input.provider).fields;
        if (fields.length > 0) throw webValidationFailed(fields);
        const provider = structuredClone(input.provider);
        if (input.apiKey !== undefined) {
          if (input.apiKey.trim() === '') throw webValidationFailed([{ field: 'apiKey', reason: 'API Key 不能为空' }]);
          provider.credentialRef = `pi:${provider.providerId}`;
        }
        next.providers = [
          ...next.providers.filter((existing) => existing.providerId !== provider.providerId),
          provider,
        ];
        next.allocation = structuredClone(input.allocation);
        next.defaults = { ...input.defaults };
        if (input.preferences !== undefined) next.preferences = structuredClone(input.preferences);
        const options = this.settingModelOptions(next);
        const available = new Set(options.filter((item) => item.available).map((item) => item.key));
        const assignment = next.allocation.assignment as unknown as Record<string, string>;
        const missing = Object.entries(assignment)
          .filter(([, key]) => !available.has(key))
          .map(([slot, key]) => ({
            field: `allocation.assignment.${slot}`,
            reason: `模型不可用：${key}`,
          }));
        if (missing.length > 0) throw webValidationFailed(missing);
        if (options.filter((item) => item.available).length === 0) {
          throw webValidationFailed([{ field: 'provider', reason: '至少需要一个启用的模型' }]);
        }
      },
      input.apiKey === undefined
        ? undefined
        : { [input.provider.providerId]: input.apiKey },
    );
  }

  private writeModelsFile(settings: SettingsView, secrets?: Record<string, string | null>): void {
    const path = this.config.modelsJsonPath;
    if (path === undefined) return;
    const doc = readModelConfig(path);
    const oldProviders = (doc.providers ?? {}) as Record<string, any>;
    const providers: Record<string, any> = {};
    for (const provider of settings.providers) {
      const oldProvider = oldProviders[provider.providerId] && typeof oldProviders[provider.providerId] === 'object'
        ? oldProviders[provider.providerId] as Record<string, any>
        : {};
      const oldModels = Array.isArray(oldProvider.models) ? oldProvider.models : [];
      const models = provider.models.map((model) => {
        const rawId = model.remoteName || model.modelId;
        const old = oldModels.find((item: any) => item !== null && typeof item === 'object' &&
          (item.id === rawId || item.id === model.modelId));
        const base = old === undefined
          ? { reasoning: false, input: ['text'], contextWindow: 128_000, maxTokens: 4096 }
          : structuredClone(old);
        return { ...base, id: rawId, name: model.name };
      });
      const raw: Record<string, any> = {
        ...oldProvider,
        baseUrl: provider.endpoint,
        api: protocolToPi(provider.protocol),
        name: provider.name,
        models,
      };
      if (secrets !== undefined && Object.prototype.hasOwnProperty.call(secrets, provider.providerId)) {
        const secret = secrets[provider.providerId];
        if (secret === null) delete raw.apiKey;
        else if (secret !== undefined) raw.apiKey = secret;
      }
      providers[provider.providerId] = raw;
    }
    writeModelConfig(path, { ...doc, providers });
  }

  async discoverModels(input: {
    protocol: ProviderView['protocol'];
    endpoint: string;
    apiKey?: string;
    providerId?: string;
  }): Promise<{ models: ProviderView['models'] }> {
    let url: URL;
    try {
      url = new URL(input.endpoint);
    } catch {
      throw webValidationFailed([{ field: 'endpoint', reason: '服务地址不是有效 URL' }]);
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
      throw webValidationFailed([{ field: 'endpoint', reason: '仅支持无账号、查询串和片段的 HTTP(S) 服务地址' }]);
    }
    if (!/\/models\/?$/.test(url.pathname)) url.pathname = `${url.pathname.replace(/\/+$/, '')}/models`;
    let key = input.apiKey;
    if ((key === undefined || key === '') && input.providerId !== undefined && this.config.modelsJsonPath !== undefined) {
      try {
        const doc = readModelConfig(this.config.modelsJsonPath) as any;
        const stored = doc?.providers?.[input.providerId]?.apiKey;
        if (typeof stored === 'string' && stored !== '') key = stored;
      } catch {
        // Treat unreadable model files as having no stored credential.
      }
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (input.protocol === 'anthropic_messages') {
      if (key !== undefined && key !== '') headers['x-api-key'] = key;
      headers['anthropic-version'] = '2023-06-01';
    } else if (key !== undefined && key !== '') {
      headers.authorization = `Bearer ${key}`;
    }
    let response: Response;
    try {
      response = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new WebApplicationError(502, 'UPSTREAM_UNAVAILABLE', '无法连接模型列表接口，请检查地址和网络', { retryable: true });
    }
    if (!response.ok) {
      throw new WebApplicationError(502, 'UPSTREAM_ERROR', `模型列表接口返回 HTTP ${response.status}`, { retryable: true });
    }
    let parsed: any;
    try {
      parsed = await response.json();
    } catch {
      throw new WebApplicationError(502, 'UPSTREAM_ERROR', '模型列表接口返回的不是有效 JSON', { retryable: true });
    }
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : Array.isArray(parsed?.models) ? parsed.models : [];
    const byId = new Map<string, ProviderView['models'][number]>();
    for (const item of list) {
      if (item === null) continue;
      const rawId = typeof item === 'string' ? item : item.id ?? item.model ?? item.name;
      if (typeof rawId !== 'string' || rawId.trim() === '') continue;
      const id = rawId.trim().slice(0, 128);
      if (byId.has(id)) continue;
      const rawName = typeof item === 'object' && item !== null && typeof item.name === 'string' && item.name.trim() !== ''
        ? item.name.trim()
        : typeof item === 'object' && item !== null && typeof item.display_name === 'string' && item.display_name.trim() !== ''
          ? item.display_name.trim()
          : id;
      byId.set(id, {
        modelId: id,
        name: rawName.slice(0, 80),
        remoteName: id,
        enabled: true,
      });
    }
    return { models: [...byId.values()].sort((a, b) => a.modelId.localeCompare(b.modelId)).slice(0, 500) };
  }

  private settingModelOptions(settings: SettingsView): Array<{
    providerId: string; modelId: string; key: string; label: string; available: boolean; reason: string | null;
  }> {
    return settings.providers.flatMap((provider) => provider.models.map((model) => ({
      providerId: provider.providerId,
      modelId: model.modelId,
      key: `${provider.providerId}/${model.modelId}`,
      label: model.name,
      available: provider.enabled && model.enabled,
      reason: !provider.enabled ? '服务商已停用' : model.enabled ? null : '模型已停用',
    })));
  }

  validateProvider(input: any): { valid: boolean; fields: Array<{ field: string; reason: string }> } {
    const current = this.snapshot();
    const fields: Array<{ field: string; reason: string }> = [];
    if (current.providers.some((item) => item.providerId !== input.providerId && item.name === input.name)) {
      fields.push({ field: 'name', reason: '服务商名称已存在' });
    }
    const modelIds = new Set<string>();
    const names = new Set<string>();
    const remotes = new Set<string>();
    for (const [index, model] of (input.models ?? []).entries()) {
      if (modelIds.has(model.modelId)) fields.push({ field: `models.${index}.modelId`, reason: '模型标识重复' });
      if (names.has(model.name)) fields.push({ field: `models.${index}.name`, reason: '模型名称重复' });
      if (remotes.has(model.remoteName)) fields.push({ field: `models.${index}.remoteName`, reason: '上游模型标识重复' });
      modelIds.add(model.modelId); names.add(model.name); remotes.add(model.remoteName);
    }
    return { valid: fields.length === 0, fields };
  }

  previewSettings(input: any): {
    version: number; affectedSlots: string[]; affectedTaskIds: string[]; alternatives: any[]; blockingReasons: string[];
  } {
    const current = this.snapshot();
    let providers = current.providers.map((provider) => structuredClone(provider)) as typeof current.providers;
    let assignment = { ...current.allocation.assignment };
    if (input.action === 'save') {
      providers = providers.some((p) => p.providerId === input.provider.providerId)
        ? providers.map((p) => p.providerId === input.provider.providerId ? structuredClone(input.provider) : p)
        : [...providers, structuredClone(input.provider)];
    } else if (input.action === 'remove') {
      providers = providers.filter((p) => p.providerId !== input.providerId);
    } else if (input.action === 'allocate') {
      assignment = { ...input.allocation.assignment };
    }
    const candidate: SettingsView = { ...current, providers, allocation: { ...current.allocation, ...(input.allocation ?? {}), assignment } };
    const options = this.settingModelOptions(candidate);
    const availableKeys = new Set(options.filter((item) => item.available).map((item) => item.key));
    const affectedSlots: string[] = [];
    if (input.action === 'reset' || input.action === 'allocate') {
      for (const slot of ['shared', 'pi', 'planner', 'worker'] as const) {
        if (assignment[slot] !== current.allocation.assignment[slot] || input.action === 'reset') affectedSlots.push(slot);
      }
    } else if (Object.values(assignment).some((key) => !availableKeys.has(key))) {
      affectedSlots.push('shared', 'pi', 'planner', 'worker');
    }
    const blockingReasons = options.some((item) => item.available) ? [] : ['至少保留一个可用模型'];
    return {
      version: current.version,
      affectedSlots,
      affectedTaskIds: [],
      alternatives: options.map((item) => ({
        providerId: item.providerId, modelId: item.modelId, label: item.label, available: item.available, reason: item.reason,
      })),
      blockingReasons,
    };
  }

  private mutateSettings(
    scopeKey: string,
    requestHash: string,
    expected: number,
    bumpDefaults: boolean,
    apply: (next: SettingsView) => void,
    secrets?: Record<string, string | null>,
  ): SettingsView {
    const idem = this.host.get('screwIdempotency') as {
      lookup(scope: string, hash: string): { kind: 'conflict' } | { kind: 'replay'; record: { response: unknown } } | { kind: 'miss' };
      save(record: { scopeKey: string; requestHash: string; statusCode: number; response: unknown }): unknown;
    };
    const existing = idem.lookup(scopeKey, requestHash);
    if (existing.kind === 'conflict') throw webIdempotencyConflict();
    if (existing.kind === 'replay') return existing.record.response as SettingsView;
    return this.host.screwStore.transaction(() => {
      const second = idem.lookup(scopeKey, requestHash);
      if (second.kind === 'conflict') throw webIdempotencyConflict();
      if (second.kind === 'replay') return second.record.response as SettingsView;
      const current = this.snapshot();
      if (current.version !== expected) {
        throw new WebApplicationError(412, 'VERSION_CONFLICT', '设置版本已变化，请重新读取', {
          extras: { currentVersion: current.version },
        });
      }
      const db = this.host.screwStore.database;
      if (readMeta(db, 'settings_snapshot_baseline_json') === undefined) {
        writeMeta(db, 'settings_snapshot_baseline_json', JSON.stringify(current));
      }
      const next = structuredClone(current);
      apply(next);
      next.version = current.version + 1;
      next.defaultsVersion = current.defaultsVersion + (bumpDefaults ? 1 : 0);
      next.updatedAt = new Date().toISOString();
      writeMeta(db, 'settings_snapshot_json', JSON.stringify(next));
      this.writeModelsFile(next, secrets);
      idem.save({ scopeKey, requestHash, statusCode: 200, response: next });
      return next;
    });
  }

  private requireModelAssignments(settings: SettingsView, assignments: SettingsView['allocation']['assignment']): void {
    const available = new Set(this.settingModelOptions(settings).filter((item) => item.available).map((item) => item.key));
    const bad = (Object.entries(assignments) as Array<[string, string]>).filter(([, key]) => !available.has(key));
    if (bad.length > 0) {
      throw new WebApplicationError(409, 'MODEL_IN_USE', '存在无法使用的模型分配，请提供替代方案', {
        fields: bad.map(([slot]) => ({ field: `assignment.${slot}`, reason: '模型不可用' })),
      });
    }
  }

  createProvider(input: any, ifMatch: unknown, key: string): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    const fields = this.validateProvider(input).fields;
    if (fields.length > 0) throw webValidationFailed(fields);
    return this.mutateSettings(`POST /api/settings/providers|${key}`, webRequestHash({ expected, input }), expected, true, (next) => {
      if (next.providers.some((p) => p.providerId === input.providerId)) {
        throw webValidationFailed([{ field: 'providerId', reason: '服务商编号已存在' }]);
      }
      next.providers = [...next.providers, structuredClone(input)];
      this.requireModelAssignments(next, next.allocation.assignment);
    });
  }

  saveProvider(providerId: string, input: any, ifMatch: unknown, key: string): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    if (input.provider.providerId !== providerId) throw webValidationFailed([{ field: 'provider.providerId', reason: '必须等于路径编号' }]);
    const fields = this.validateProvider(input.provider).fields;
    if (fields.length > 0) throw webValidationFailed(fields);
    return this.mutateSettings(`PUT /api/settings/providers/${providerId}|${key}`, webRequestHash({ expected, input }), expected, true, (next) => {
      if (!next.providers.some((p) => p.providerId === providerId)) throw webNotFound(`Provider not found: ${providerId}`);
      next.providers = next.providers.map((p) => p.providerId === providerId ? structuredClone(input.provider) : p);
      if (input.replacements !== undefined) next.allocation.assignment = { ...input.replacements };
      this.requireModelAssignments(next, next.allocation.assignment);
    });
  }

  removeProvider(providerId: string, input: any, ifMatch: unknown, key: string): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    return this.mutateSettings(`POST /api/settings/providers/${providerId}/remove|${key}`, webRequestHash({ expected, input }), expected, true, (next) => {
      if (!next.providers.some((p) => p.providerId === providerId)) throw webNotFound(`Provider not found: ${providerId}`);
      next.providers = next.providers.filter((p) => p.providerId !== providerId);
      if (input.replacements !== undefined) next.allocation.assignment = { ...input.replacements };
      this.requireModelAssignments(next, next.allocation.assignment);
    });
  }

  saveAllocation(input: any, ifMatch: unknown, key: string): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    return this.mutateSettings(`PUT /api/settings/allocation|${key}`, webRequestHash({ expected, input }), expected, true, (next) => {
      this.requireModelAssignments(next, input.assignment);
      next.allocation = structuredClone(input);
    });
  }

  saveDefaults(input: any, ifMatch: unknown, key: string): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    return this.mutateSettings(`PUT /api/settings/defaults|${key}`, webRequestHash({ expected, input }), expected, true, (next) => {
      next.defaults = { ...input };
    });
  }

  savePreferences(input: any, ifMatch: unknown, key: string): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    return this.mutateSettings(`PUT /api/settings/preferences|${key}`, webRequestHash({ expected, input }), expected, false, (next) => {
      next.preferences = { ...input };
    });
  }

  resetSettings(ifMatch: unknown, key: string): SettingsView {
    const expected = Number(String(ifMatch).replace(/^"|"$/g, ''));
    if (!Number.isSafeInteger(expected) || expected < 1) throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 格式错误');
    return this.mutateSettings(`POST /api/settings/reset|${key}`, webRequestHash({ expected }), expected, true, (next) => {
      const baseline = readMeta(this.host.screwStore.database, 'settings_snapshot_baseline_json');
      if (baseline === undefined) return;
      const base = JSON.parse(baseline) as SettingsView;
      next.providers = structuredClone(base.providers);
      next.allocation = structuredClone(base.allocation);
      next.defaults = structuredClone(base.defaults);
      next.preferences = structuredClone(base.preferences);
    });
  }

  /** Web assignments use local IDs. Pi's catalog stores the upstream IDs written by writeModelsFile. */
  runtimeModel(role: ModelRole, task?: Partial<ResolvedConfigView>): string | undefined {
    const override = this.config.defaultModel?.trim();
    if (override) return override;
    const settings = this.snapshot();
    let key = assignedKey(settings, role);
    const id = task?.models?.[role];
    if (id && id !== 'unconfigured') {
      const matches = task?.modelSnapshots?.filter((model) => model.modelId === id) ?? [];
      if (matches.length === 1) {
        key = `${matches[0]!.providerId}/${id}`;
      } else if (matches.length > 1) {
        // The snapshot groups by provider/model. Only unchanged defaults can disambiguate roles.
        if (task?.defaultsVersion !== settings.defaultsVersion ||
            !matches.some((model) => `${model.providerId}/${id}` === key)) {
          throw new Error(`${role} 的任务模型对应多个服务商，请重新保存任务的模型分配。`);
        }
      } else {
        throw new Error(`${role} 的任务模型缺少服务商信息，请重新保存任务的模型分配。`);
      }
    }
    if (!key || key === 'unconfigured') return undefined;
    for (const provider of settings.providers) {
      const model = provider.models.find((item) => `${provider.providerId}/${item.modelId}` === key);
      if (provider.enabled && model?.enabled) {
        return `${provider.providerId}/${model.remoteName || model.modelId}`;
      }
    }
    throw new Error(`${role} 的模型或服务商不可用，请检查系统设置和任务的模型分配。`);
  }

  /**
   * Resolve the current read-only model allocation into the task DTO shape.
   * The provider-prefixed assignment is converted to a modelId per role while
   * provider/model display names are kept in modelSnapshots.
   */
  resolvedDefaults(
    settings: SettingsView = this.snapshot(),
    overrides: Partial<ResolvedConfigView['models']> = {},
  ): ResolvedConfigView {
    const roles = ['pi', 'planner', 'worker'] as const;
    const models: ResolvedConfigView['models'] = {
      pi: 'unconfigured',
      planner: 'unconfigured',
      worker: 'unconfigured',
    };
    const snapshots: ResolvedConfigView['modelSnapshots'] = [];
    const unavailable = new Set<string>();
    for (const role of roles) {
      let assignment = assignedKey(settings, role);
      const requested = overrides[role];
      if (requested !== undefined) {
        const candidates = settings.providers.filter((provider) => provider.enabled &&
          provider.models.some((model) => model.enabled && model.modelId === requested));
        if (candidates.length === 1) {
          assignment = `${candidates[0]!.providerId}/${requested}`;
        } else if (!candidates.some((provider) => `${provider.providerId}/${requested}` === assignment)) {
          throw webValidationFailed([{
            field: `overrides.models.${role}`,
            reason: candidates.length === 0 ? `模型不可用：${requested}` : '同名模型对应多个服务商，请先在系统设置中指定服务商',
          }]);
        }
      }
      let found = false;
      for (const provider of settings.providers) {
        for (const model of provider.models) {
          if (`${provider.providerId}/${model.modelId}` === assignment) {
            models[role] = model.modelId;
            found = true;
            if (!snapshots.some((item) => item.providerId === provider.providerId && item.modelId === model.modelId)) {
              snapshots.push({
                providerId: provider.providerId,
                modelId: model.modelId,
                providerName: provider.name,
                modelName: model.name,
              });
            }
          }
        }
      }
      if (!found) unavailable.add(models[role]);
    }
    return {
      defaultsVersion: settings.defaultsVersion,
      modelSnapshots: snapshots,
      source: 'inherited',
      models,
      parameters: {
        pi: { ...settings.allocation.options.pi },
        planner: { ...settings.allocation.options.planner },
        worker: { ...settings.allocation.options.worker },
      },
      budget: { ...settings.defaults },
      unavailableModelIds: [...unavailable],
    };
  }

  modelOptions(settings: SettingsView = this.snapshot()): Array<{
    providerId: string;
    modelId: string;
    label: string;
    available: boolean;
    reason: string | null;
  }> {
    return settings.providers.flatMap((provider) =>
      provider.models.map((model) => ({
        providerId: provider.providerId,
        modelId: model.modelId,
        label: model.name,
        available: provider.enabled && model.enabled,
        reason: !provider.enabled ? '服务商已停用' : model.enabled ? null : '模型已停用',
      })),
    );
  }
}

export const SettingsPlugin: Plugin.Object<SettingsPluginConfig> = {
  name: 'screw-settings',
  Config: SettingsPluginConfigSchema as unknown as Plugin.Object<SettingsPluginConfig>['Config'],
  inject: ['screwStore'],
  apply(ctx: Context, config: SettingsPluginConfig = {}): void {
    new SettingsService(ctx, config);
  },
};
