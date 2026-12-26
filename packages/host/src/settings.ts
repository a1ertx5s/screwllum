import { existsSync, readFileSync } from 'node:fs';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type {} from './contracts.js';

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
    start: 'dash';
    motion: boolean;
    chatOpen: boolean;
    recents: boolean;
    shortcut: 'enter';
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
  if (path === undefined || !existsSync(path)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const rawProviders = (parsed as { providers?: unknown }).providers;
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

  snapshot(now: string = new Date().toISOString()): SettingsView {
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

  /**
   * Resolve the current read-only model allocation into the task DTO shape.
   * The provider-prefixed assignment is converted to a modelId per role while
   * provider/model display names are kept in modelSnapshots.
   */
  resolvedDefaults(settings: SettingsView = this.snapshot()): ResolvedConfigView {
    const roles = ['pi', 'planner', 'worker'] as const;
    const models: ResolvedConfigView['models'] = {
      pi: 'unconfigured',
      planner: 'unconfigured',
      worker: 'unconfigured',
    };
    const snapshots: ResolvedConfigView['modelSnapshots'] = [];
    const unavailable = new Set<string>();
    for (const role of roles) {
      const assignment = settings.allocation.assignment[role];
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
        available: model.enabled,
        reason: model.enabled ? null : '模型已停用',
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
