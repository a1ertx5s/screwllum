import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  evaluatePolicy,
  type PolicyActionInput,
  type PolicyDecision,
} from '@screwllum/core';
import type {} from './contracts.js';

export class PolicyService extends Service {
  constructor(private readonly host: Context) {
    super(host, 'screwPolicy');
  }

  checkAction(action: PolicyActionInput, now: Date = new Date()): PolicyDecision {
    const engagement = this.host.screwEngagement.getEngagement(action.engagementId);
    if (engagement === undefined) {
      return {
        outcome: 'deny',
        reasons: [
          {
            code: 'ENGAGEMENT_NOT_FOUND',
            message: `Engagement not found: ${action.engagementId}`,
          },
        ],
        engagementId: action.engagementId,
        scopeVersion: 0,
      };
    }
    return evaluatePolicy(engagement, action, now);
  }
}

export const PolicyPlugin: Plugin.Object<undefined> = {
  name: 'screw-policy',
  inject: ['screwEngagement'],
  apply(ctx: Context): void {
    new PolicyService(ctx);
  },
};
