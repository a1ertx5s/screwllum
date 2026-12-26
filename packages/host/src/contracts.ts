import type {
  AgentRuntime,
  ChatAgentRuntime,
  ToolExecutor,
} from '@screwllum/core';
import type { ApprovalService } from './approvals.js';
import type { ArtifactService } from './artifacts.js';
import type { BudgetService } from './budget.js';
import type { ChatSessionService } from './chat-sessions.js';
import type { EngagementService } from './engagement.js';
import type { EngineService } from './engine.js';
import type { EvidenceService } from './evidence.js';
import type { FindingService } from './findings.js';
import type { OperatorService } from './operator.js';
import type { PolicyService } from './policy.js';
import type { StoreService } from './store.js';
import type { ToolGatewayService } from './tools.js';

/**
 * The host package owns the Cordis type surface for its first-party services.
 * `screwPi` is structurally typed as the framework-independent AgentRuntime
 * contract, so the real Pi plugin and the test fake are interchangeable.
 */
declare module '@deepseek-ai/cordis' {
  interface Context {
    screwStore: StoreService;
    screwEngine: EngineService;
    screwPi: AgentRuntime;
    screwEngagement: EngagementService;
    screwPolicy: PolicyService;
    screwBudget: BudgetService;
    screwEvidence: EvidenceService;
    screwApprovals: ApprovalService;
    screwTools: ToolGatewayService;
    screwFindings: FindingService;
    screwChatSessions: ChatSessionService;
    screwPiChat: ChatAgentRuntime;
    screwOperator: OperatorService;
    screwArtifacts: ArtifactService;
    /** Optional execution plugin; absent in M2a unless a runtime/executor plugin is mounted. */
    screwExecutor?: ToolExecutor;
  }
}

export {};
