import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type {
  ToolExecutionRequest,
  ToolExecutionResult,
  ToolExecutor,
} from '@screwllum/core';

export interface FakeExecutorConfig {
  result?: ToolExecutionResult;
}

export class FakeExecutorService extends Service implements ToolExecutor {
  readonly calls: ToolExecutionRequest[] = [];
  private readonly config: FakeExecutorConfig;

  constructor(ctx: Context, config: FakeExecutorConfig) {
    super(ctx, 'screwExecutor');
    this.config = config;
  }

  async execute(request: ToolExecutionRequest): Promise<ToolExecutionResult> {
    this.calls.push(request);
    return this.config.result ?? {
      ok: true,
      data: { status: 200, body: 'fake executor result' },
    };
  }
}

export const FakeExecutorPlugin: Plugin.Object<FakeExecutorConfig | undefined> = {
  name: 'screw-fake-executor',
  apply(ctx: Context, config: FakeExecutorConfig = {}): void {
    new FakeExecutorService(ctx, config);
  },
};
