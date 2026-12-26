import type { JsonValue } from './agent-runtime.js';

export interface AppendActivityInput {
  kind: string;
  actor: string;
  message: string;
  taskId?: string | null;
  data?: JsonValue | null;
  occurredAt?: string;
}

export interface ActivityRecord {
  id: number;
  occurredAt: string;
  kind: string;
  actor: string;
  taskId: string | null;
  message: string;
  data: JsonValue | null;
}
