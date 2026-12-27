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
import type { EventsService } from './events.js';
import type { FindingService } from './findings.js';
import type { IdempotencyService } from './idempotency.js';
import type { NotificationsService } from './notifications.js';
import type { OperatorService } from './operator.js';
import type { PolicyService } from './policy.js';
import type { SettingsService } from './settings.js';
import type { StoreService } from './store.js';
import type { ToolGatewayService } from './tools.js';
import type { WebBatchBService } from './web-batch-b.js';
import type { WebM3Service } from './web-m3.js';
import type { WebM4Service } from './web-m4.js';
import type { WebResultsService } from './web-results.js';
import type { WorkspaceService } from './workspace.js';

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
    screwEvents: EventsService;
    screwIdempotency: IdempotencyService;
    screwSettings: SettingsService;
    screwWorkspace: WorkspaceService;
    screwNotifications: NotificationsService;
    screwWebBatchB: WebBatchBService;
    screwWebM3: WebM3Service;
    screwWebM4: WebM4Service;
    screwWebResults: WebResultsService;
    /** Optional execution plugin; absent in M2a unless a runtime/executor plugin is mounted. */
    screwExecutor?: ToolExecutor;
  }
}

export {};
