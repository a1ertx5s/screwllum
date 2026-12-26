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
  FindingPlugin,
  HttpProbeExecutorPlugin,
  OperatorPlugin,
  PolicyPlugin,
  StorePlugin,
  ToolsPlugin,
} from '@screwllum/host';
import {
  PiPlugin,
  defaultPiPluginConfig,
} from '@screwllum/plugin-pi';

export interface CliHostOptions {
  storePath: string;
  agentDir?: string;
  evidenceDir?: string;
  model?: string;
  chatDir?: string;
  reportDir?: string;
  artifactDir?: string;
}

/**
 * The single composition root. First-party capabilities are mounted in
 * dependency order: persistence, budget, domain, policy, the Pi runtime plugin,
 * then the engine which injects `screwStore` and `screwPi`.
 */
export async function createCliHost(options: CliHostOptions): Promise<Context> {
  const ctx = new Context();
  const evidenceDir =
    options.evidenceDir ??
    (options.storePath === ':memory:'
      ? join(tmpdir(), 'screwllum-doctor-evidence')
      : join(dirname(options.storePath), 'evidence'));
  const piConfig = defaultPiPluginConfig(options.agentDir);
  if (options.model !== undefined) piConfig.defaultModel = options.model;
  const dataDir = options.storePath === ':memory:' ? tmpdir() : dirname(options.storePath);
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
    });
    return ctx;
  } catch (error) {
    await ctx.fiber.dispose();
    throw error;
  }
}
