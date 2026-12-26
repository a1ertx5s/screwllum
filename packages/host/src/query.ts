import type { Context } from '@deepseek-ai/cordis';
import type {
  ActivityRecord,
  AgentRuntimeProbe,
} from '@screwllum/core';
import type {} from './contracts.js';

export interface ScrewllumOverview {
  ok: boolean;
  services: {
    screwStore: boolean;
    screwPi: boolean;
    screwEngine: boolean;
    screwEngagement: boolean;
    screwPolicy: boolean;
    screwBudget: boolean;
    screwEvidence: boolean;
    screwApprovals: boolean;
    screwTools: boolean;
    screwFindings: boolean;
  };
  runtime: AgentRuntimeProbe;
  recentActivity: ActivityRecord[];
}

/**
 * Read model used by both CLI and TUI. UIs never hold repository/query state of
 * their own; this projection can be rebuilt from host services at any time.
 */
export async function getOverview(ctx: Context): Promise<ScrewllumOverview> {
  const services = {
    screwStore: ctx.get('screwStore') !== undefined,
    screwPi: ctx.get('screwPi') !== undefined,
    screwEngine: ctx.get('screwEngine') !== undefined,
    screwEngagement: ctx.get('screwEngagement') !== undefined,
    screwPolicy: ctx.get('screwPolicy') !== undefined,
    screwBudget: ctx.get('screwBudget') !== undefined,
    screwEvidence: ctx.get('screwEvidence') !== undefined,
    screwApprovals: ctx.get('screwApprovals') !== undefined,
    screwTools: ctx.get('screwTools') !== undefined,
    screwFindings: ctx.get('screwFindings') !== undefined,
  };
  let runtime: AgentRuntimeProbe;
  try {
    runtime = await ctx.screwPi.probe();
  } catch (error) {
    runtime = {
      runtime: 'unknown',
      available: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  return {
    ok:
      services.screwStore &&
      services.screwPi &&
      services.screwEngine &&
      services.screwEngagement &&
      services.screwPolicy &&
      services.screwBudget &&
      services.screwEvidence &&
      services.screwApprovals &&
      services.screwTools &&
      services.screwFindings &&
      runtime.available,
    services,
    runtime,
    recentActivity: services.screwStore ? ctx.screwStore.listActivity(10) : [],
  };
}
