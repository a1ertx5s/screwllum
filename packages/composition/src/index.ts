import { Context } from '@deepseek-ai/cordis';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ApprovalPlugin,
  ArtifactPlugin,
  BudgetPlugin,
  ChatSessionsPlugin,
  EngagementPlugin,
  EnginePlugin,
  EvidencePlugin,
  EventsPlugin,
  FindingPlugin,
  HttpProbeExecutorPlugin,
  IdempotencyPlugin,
  NotificationsPlugin,
  OperatorPlugin,
  PolicyPlugin,
  SettingsPlugin,
  StorePlugin,
  ToolsPlugin,
  WebBatchBPlugin,
  WebM3Plugin,
  WebM4Plugin,
  WebResultsPlugin,
  WorkspacePlugin,
} from '@screwllum/host';
import { PiPlugin, defaultPiPluginConfig } from '@screwllum/plugin-pi';

export type ScrewllumRuntimeProfile = 'cli' | 'web';

export interface ScrewllumRuntimeOptions {
  storePath: string;
  profile?: ScrewllumRuntimeProfile;
  agentDir?: string;
  evidenceDir?: string;
  model?: string;
  chatDir?: string;
  reportDir?: string;
  artifactDir?: string;
  modelsJsonPath?: string;
  eventRetentionMs?: number;
  idempotencyRetentionMs?: number;
}

/**
 * The single plugin assembly root shared by CLI and Web profiles. Business
 * capabilities stay in their own Cordis plugins; profile only selects the
 * assembly/config used by the process entry point.
 */
export async function createScrewllumRuntime(
  options: ScrewllumRuntimeOptions,
): Promise<Context> {
  const ctx = new Context();
  const profile = options.profile ?? 'cli';
  const dataDir = options.storePath === ':memory:' ? tmpdir() : dirname(options.storePath);
  const evidenceDir =
    options.evidenceDir ??
    (options.storePath === ':memory:'
      ? join(tmpdir(), 'screwllum-doctor-evidence')
      : join(dataDir, 'evidence'));
  const piConfig = defaultPiPluginConfig(options.agentDir);
  if (options.model !== undefined) piConfig.defaultModel = options.model;
  const modelsJsonPath = options.modelsJsonPath ?? join(piConfig.agentDir, 'models.json');
  try {
    await ctx.plugin(StorePlugin, { path: options.storePath });
    await ctx.plugin(ChatSessionsPlugin);
    await ctx.plugin(ArtifactPlugin, {
      dir: options.artifactDir ?? join(dataDir, 'artifacts'),
    });
    await ctx.plugin(BudgetPlugin);
    await ctx.plugin(EngagementPlugin);
    await ctx.plugin(FindingPlugin);
    await ctx.plugin(PolicyPlugin);
    await ctx.plugin(EvidencePlugin, { dir: evidenceDir });
    await ctx.plugin(ApprovalPlugin, { ttlMs: 300_000, pollIntervalMs: 100 });
    await ctx.plugin(ToolsPlugin);
    await ctx.plugin(HttpProbeExecutorPlugin, {
      timeoutMs: 12_000,
      maxBodyBytes: 65_536,
    });
    await ctx.plugin(PiPlugin, piConfig);
    await ctx.plugin(EnginePlugin);
    await ctx.plugin(OperatorPlugin, {
      sessionDir: options.chatDir ?? join(dataDir, 'chat'),
      reportDir: options.reportDir ?? join(dataDir, 'reports'),
      ...(profile === 'web'
        ? { defaultApprovalMode: 'human' as const, defaultLoopMode: 'single' as const, webProfile: true }
        : {}),
    });
    await ctx.plugin(EventsPlugin, {
      ...(options.eventRetentionMs === undefined ? {} : { retentionMs: options.eventRetentionMs }),
    });
    await ctx.plugin(IdempotencyPlugin, {
      ...(options.idempotencyRetentionMs === undefined
        ? {}
        : { retentionMs: options.idempotencyRetentionMs }),
    });
    await ctx.plugin(SettingsPlugin, {
      modelsJsonPath,
      ...(options.model === undefined ? {} : { defaultModel: options.model }),
    });
    await ctx.plugin(WorkspacePlugin);
    await ctx.plugin(NotificationsPlugin);
    await ctx.plugin(WebBatchBPlugin);
    if (profile === 'web') {
      await ctx.plugin(WebM3Plugin);
      await ctx.plugin(WebM4Plugin);
      await ctx.plugin(WebResultsPlugin);
    }
    return ctx;
  } catch (error) {
    await ctx.fiber.dispose();
    throw error;
  }
}
