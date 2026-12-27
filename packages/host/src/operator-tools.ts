import type { AgentToolSpec } from '@screwllum/core';

const scopeRule = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['domain', 'host', 'ip', 'cidr'] },
    value: { type: 'string' },
  },
  required: ['kind', 'value'],
  additionalProperties: false,
};

const budgetSchema = {
  type: 'object',
  properties: {
    turns: { type: 'integer', minimum: 1 },
    toolCalls: { type: 'integer', minimum: 1 },
    tokens: { type: 'integer', minimum: 1 },
    wallClockMs: { type: 'integer', minimum: 1 },
  },
  additionalProperties: false,
};

const taskIdProperty = { type: 'string', description: 'Task id returned by task_create.' };
const findingIdProperty = { type: 'string', description: 'Finding id returned by finding_list/finding_show.' };

export const OPERATOR_TOOL_SPECS: AgentToolSpec[] = [
  {
    name: 'engagement_create',
    label: 'Create engagement',
    description:
      'Create the Engagement for this chat session. Minimal input is target (URL/host). The host fills authorization, time window, default risks, capabilities, ports and budget when omitted. Binds the session on success and returns engagementId.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Authorized target URL or host, e.g. https://app.example.test/' },
        name: { type: 'string' },
        authorizationRef: { type: 'string' },
        allow: { type: 'array', items: scopeRule, minItems: 1 },
        deny: { type: 'array', items: scopeRule },
        ports: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 65535 } },
        allowedRisks: { type: 'array', items: { type: 'string', enum: ['passive', 'active', 'intrusive'] } },
        autoApproveRisks: { type: 'array', items: { type: 'string', enum: ['passive', 'active', 'intrusive'] } },
        allowedCapabilities: { type: 'array', items: { type: 'string' } },
        notBefore: { type: 'string' },
        notAfter: { type: 'string' },
        budget: budgetSchema,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'engagement_show',
    label: 'Show bound engagement',
    description: 'Return the Engagement bound to this chat session.',
    parameters: {
      type: 'object',
      properties: { engagementId: { type: 'string' } },
      required: ['engagementId'],
      additionalProperties: false,
    },
  },
  {
    name: 'task_create',
    label: 'Create and bind task',
    description:
      'Create a Task under the session-bound Engagement and bind it to this chat session. Returns taskId and goalIds used by subsequent tools.',
    parameters: {
      type: 'object',
      properties: {
        engagementId: { type: 'string' },
        kind: {
          type: 'string',
          enum: ['general', 'web', 'reverse', 'crypto', 'pwn', 'code_audit', 'forensics', 'misc'],
          description: 'Task category; default general.',
        },
        title: { type: 'string' },
        description: { type: 'string' },
        artifactIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Session artifact IDs from artifact_list. Their files are copied into Worker scratch.',
        },
        localPaths: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Local file paths explicitly named by the user in chat (e.g. /Volumes/.../flat_fsm.ppm). The host copies each file into the session artifact store and Worker scratch; the Operator does not read the file itself.',
        },
        goals: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              vulnClass: { type: ['string', 'null'] },
            },
            required: ['text'],
            additionalProperties: false,
          },
        },
      },
      required: ['engagementId', 'title', 'goals'],
      additionalProperties: false,
    },
  },
  {
    name: 'task_list',
    label: 'List session tasks',
    description:
      'List all Tasks owned by this chat session, including their kind and status. Use this to pick the next unfinished competition task.',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['draft', 'active', 'paused', 'closing', 'completed', 'failed', 'cancelled'],
        },
        kind: {
          type: 'string',
          enum: ['general', 'web', 'reverse', 'crypto', 'pwn', 'code_audit', 'forensics', 'misc'],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'artifact_list',
    label: 'List session artifacts',
    description:
      'List local files already attached to this chat session (id, filename, size, sha256, attached taskId). Use their artifactId in task_create.',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'file_read',
    label: 'Read session file',
    description:
      'Read text from a file attached to this chat session (artifactId) or from a local file path explicitly provided by the user in the conversation (path). Read-only; supports byte offset and limit for large files. Never use this to scan the host, environment, credentials, other sessions, or unrelated files.',
    parameters: {
      type: 'object',
      properties: {
        artifactId: {
          type: 'string',
          description: 'Session attachment id returned by artifact_list or upload.',
        },
        path: {
          type: 'string',
          description: 'Local file path explicitly provided by the user in this conversation.',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          description: 'Zero-based byte offset; default 0.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 262144,
          description: 'Maximum bytes to return; default 65536.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'web_fetch',
    label: 'Fetch web resource',
    description:
      'Read-only HTTP GET or HEAD against a target authorized by a session-bound Engagement. Use for challenge listings, API metadata, documentation or other public information needed for planning, not for state-changing requests. Supports custom headers for authenticated APIs. Redirects are not followed. Returns status, headers and a bounded UTF-8 body.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'HTTP or HTTPS URL to read. Credentials in the URL are not allowed.',
        },
        method: {
          type: 'string',
          enum: ['GET', 'HEAD'],
          description: 'Read-only HTTP method; default GET.',
        },
        engagementId: {
          type: 'string',
          description:
            'Optional session-bound Engagement authorizing this host. Defaults to the active Task Engagement or the only Engagement bound to the session.',
        },
        headers: {
          type: 'object',
          description:
            'Optional request headers such as Authorization or BENCHMARK_TOKEN. Header values are redacted from the tool-call audit log.',
          additionalProperties: { type: 'string', maxLength: 4096 },
          maxProperties: 32,
        },
        maxBytes: {
          type: 'integer',
          minimum: 1,
          maximum: 524288,
          description: 'Maximum response body bytes to return; default 131072.',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'task_start',
    label: 'Start task',
    description: 'Transition the bound Task from draft to active.',
    parameters: {
      type: 'object',
      properties: { taskId: taskIdProperty },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'task_show',
    label: 'Show task',
    description:
      'Return authoritative Task state: task, goals, intents, facts, budget balances, wrapup, lastCheckpoint, and finding summaries.',
    parameters: {
      type: 'object',
      properties: { taskId: taskIdProperty },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'task_run',
    label: 'Run task once',
    description:
      'Run the existing Screwllum Engine once for the bound Task, with parallel Workers. Returns result status/reason/steps; does not auto top-up.',
    parameters: {
      type: 'object',
      properties: {
        taskId: taskIdProperty,
        maxSteps: { type: 'integer', minimum: 1 },
        maxWorkers: { type: 'integer', minimum: 1, maximum: 8 },
      },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'budget_top_up',
    label: 'Top up task budget',
    description:
      'Increase the bound Task budget within the chat session envelope. At least one of turns or toolCalls is required.',
    parameters: {
      type: 'object',
      properties: {
        taskId: taskIdProperty,
        turns: { type: 'integer', minimum: 1 },
        toolCalls: { type: 'integer', minimum: 1 },
      },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'task_resume',
    label: 'Resume task',
    description: 'Resume the bound Task from paused to active.',
    parameters: {
      type: 'object',
      properties: { taskId: taskIdProperty },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'task_add_intents',
    label: 'Add task intents',
    description:
      'Inject concrete exploration directions into the bound active Task. Use after inspecting facts when the inner planner has no new ideas; resume a paused Task first. Returns intentIds.',
    parameters: {
      type: 'object',
      properties: {
        taskId: taskIdProperty,
        intents: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              priority: { type: 'integer' },
              dedupeKey: { type: 'string' },
            },
            required: ['summary'],
            additionalProperties: false,
          },
        },
      },
      required: ['taskId', 'intents'],
      additionalProperties: false,
    },
  },
  {
    name: 'task_close',
    label: 'Close task',
    description: 'Close the bound Task with result completed, failed, or cancelled. Use after generating the report or when the objective is definitively blocked/complete.',
    parameters: {
      type: 'object',
      properties: {
        taskId: taskIdProperty,
        result: { type: 'string', enum: ['completed', 'failed', 'cancelled'] },
      },
      required: ['taskId', 'result'],
      additionalProperties: false,
    },
  },
  {
    name: 'finding_list',
    label: 'List findings',
    description: 'List evidence-bound finding candidates and their verification status for the bound Task.',
    parameters: {
      type: 'object',
      properties: {
        taskId: taskIdProperty,
        status: { type: 'string', enum: ['candidate', 'verified', 'rejected'] },
      },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'finding_show',
    label: 'Show finding',
    description: 'Show one finding of the bound Task with its verification records and evidence references.',
    parameters: {
      type: 'object',
      properties: { findingId: findingIdProperty },
      required: ['findingId'],
      additionalProperties: false,
    },
  },
  {
    name: 'finding_verify',
    label: 'Verify finding',
    description:
      'Explicitly mark a candidate finding verified. Only use when existing Task evidence supports reproducibility. Records verifiedBy as operator-agent.',
    parameters: {
      type: 'object',
      properties: {
        findingId: findingIdProperty,
        note: { type: 'string' },
        evidenceRefs: { type: 'array', items: { type: 'string' } },
      },
      required: ['findingId', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'finding_reject',
    label: 'Reject finding',
    description:
      'Explicitly reject a duplicate, non-reproducible, or unsupported finding candidate. Records verifiedBy as operator-agent.',
    parameters: {
      type: 'object',
      properties: {
        findingId: findingIdProperty,
        note: { type: 'string' },
        evidenceRefs: { type: 'array', items: { type: 'string' } },
      },
      required: ['findingId', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'report_generate',
    label: 'Generate report',
    description:
      'Generate a Markdown or JSON report for the bound Task into the host-owned report directory and return its path.',
    parameters: {
      type: 'object',
      properties: {
        taskId: taskIdProperty,
        format: { type: 'string', enum: ['markdown', 'json'] },
        verifiedOnly: { type: 'boolean' },
      },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
];
