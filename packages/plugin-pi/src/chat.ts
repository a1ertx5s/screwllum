import { Service, type Context } from '@deepseek-ai/cordis';
import type {
  AgentToolHandler,
  ChatAgentRuntime,
  ChatRuntimeEvent,
  ChatTurnHandle,
  ChatTurnRequest,
} from '@screwllum/core';
import type { PiRuntimeService } from './index.js';

/**
 * Cordis-facing chat contract over PiRuntimeService. It shares the existing
 * isolated child-process lifecycle rather than duplicating worker management.
 */
export class PiChatRuntimeService extends Service implements ChatAgentRuntime {
  constructor(
    ctx: Context,
    private readonly runtime: PiRuntimeService,
  ) {
    super(ctx, 'screwPiChat');
  }

  runTurn(
    request: ChatTurnRequest,
    handler: AgentToolHandler,
    options: { signal?: AbortSignal; onEvent?: (event: ChatRuntimeEvent) => void } = {},
  ): ChatTurnHandle {
    return this.runtime.runChatTurn(request, handler, options);
  }
}
