import type { Context } from '@deepseek-ai/cordis';
import { createScrewllumRuntime, type ScrewllumRuntimeOptions } from '@screwllum/composition';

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
 * Backward-compatible CLI assembly facade. The shared plugin manifest lives in
 * @screwllum/composition so Web and CLI cannot drift apart.
 */
export async function createCliHost(options: CliHostOptions): Promise<Context> {
  return createScrewllumRuntime({ ...options, profile: 'cli' } satisfies ScrewllumRuntimeOptions);
}
