import type { S, Task } from '../api/client'

export const asOf = '2026-12-26T14:32:18+08:00'
export const mainId = 'TSK-2026-048'
const secondId = 'TSK-2026-045'
const thirdId = 'TSK-2026-039'

export const engagements: S['EngagementSnapshot'][] = [
  {
    engagementId: 'AUTH-048',
    name: '星云商城预发布环境',
    scope: 'staging.nebula.test',
    version: 3,
    validFrom: '2026-12-01',
    validTo: '2026-12-31',
    policy: 'confirm_write',
    exclusions: ['生产环境'],
  },
  {
    engagementId: 'AUTH-039',
    name: '内部资料复核',
    scope: 'docs.example.test',
    version: 2,
    validFrom: '2026-11-13',
    validTo: '2027-01-28',
    policy: 'read_only',
    exclusions: ['未归档文档'],
  },
]

const params = { temperature: 0.3, maxTokens: 4096 }
export const config: S['ResolvedConfig'] = {
  defaultsVersion: 1,
  source: 'inherited',
  models: { pi: 'local.a', planner: 'local.a', worker: 'local.a' },
  modelSnapshots: [
    { modelId: 'local.a', modelName: 'DeepSeek Chat', providerId: 'local', providerName: '本地示例' },
  ],
  parameters: { pi: params, planner: params, worker: params },
  budget: { workers: 3, turns: 30, calls: 60 },
  unavailableModelIds: [],
}
export function actions(status: Task['status']): Task['actions'] {
  switch (status) {
    case 'draft':
      return ['start', 'configure']
    case 'active':
      return ['pause', 'end']
    case 'paused':
      return ['resume', 'end', 'configure']
    default:
      return []
  }
}

export function session(sessionId: string, title: string, taskIds: string[] = []): S['Session'] {
  return {
    sessionId,
    title,
    state: 'open',
    pinned: false,
    activeTaskId: taskIds[0] ?? null,
    taskIds,
    version: 1,
    lastActivityAt: asOf,
  }
}
export function makeTask(
  taskId: string,
  sessionId: string,
  name: string,
  engagement: S['EngagementSnapshot'],
  status: Task['status'],
): Task {
  const running = taskId === mainId
  return {
    taskId,
    sessionId,
    name,
    engagementId: engagement.engagementId,
    engagementName: engagement.name,
    kind: taskId === mainId || taskId === secondId ? 'web' : 'general',
    status,
    actions: actions(status),
    phase: running ? '整理审计摘要' : status === 'completed' ? '已归档' : '待开始',
    lastActivity: running
      ? 'Worker 03 请求审批'
      : status === 'completed'
        ? '已完成资料复核'
        : '已创建任务',
    pendingApprovalIds: running ? ['APR-012'] : [],
    pendingApprovals: running ? 1 : 0,
    waitReason: null,
    progress: running ? 67 : status === 'completed' ? 100 : 0,
    progressBasis: '已完成意图占比',
    updatedAt:
      taskId === secondId
        ? '2026-12-24T16:40:00+08:00'
        : taskId === thirdId
          ? '2026-12-22T16:40:00+08:00'
          : asOf,
    version: 1,
  }
}

export function message(
  sessionId: string,
  taskId: string | null,
  role: S['Message']['role'],
  text: string,
  sequence: number,
  turnId: string,
): S['Message'] {
  return {
    sessionId,
    taskId,
    role,
    text,
    sequence,
    turnId,
    messageId: sessionId + '-msg-' + sequence,
    createdAt: asOf,
    state: 'complete',
    lastIndex: 0,
    replyTo: null,
    attachmentIds: [],
    citations: [],
    links: [],
    version: 1,
  }
}

export function initialData() {
  const tasks = [
    makeTask(mainId, 'nebula', '星云商城安全评估', engagements[0], 'active'),
    makeTask(secondId, 'nebula', '开放平台 API 复核', engagements[0], 'completed'),
    makeTask(thirdId, 'docs', '内部文档站基线检查', engagements[1], 'completed'),
  ]
  const sessions = [
    session('nebula', '星云平台联合评估', [mainId, secondId]),
    session('docs', '内部文档基线复查', [thirdId]),
    session('archive', '季度交付资料整理'),
  ]
  const messages = [
    message('nebula', null, 'user', '先汇总本次联合评估的范围。', 1, 'turn-1'),
    message(
      'nebula',
      null,
      'assistant',
      '本会话关联商城和开放平台两项任务，可分别查看详情。',
      2,
      'turn-1',
    ),
    message('nebula', secondId, 'assistant', '开放平台 API 复核已完成，24 条证据已归档。', 3, 'turn-2'),
    message('nebula', mainId, 'user', '请优先复核会话配置，汇总进度。', 4, 'turn-3'),
    message('nebula', mainId, 'assistant', '我已调用 Planner，把会话配置列为本轮重点。', 5, 'turn-3'),
    message(
      'nebula',
      mainId,
      'assistant',
      '已确认会话有效期超出基线。还有一项文件写入请求等你审批。',
      6,
      'turn-3',
    ),
    message('docs', thirdId, 'assistant', '完成基线复查，归档材料已就绪。', 1, 'turn-4'),
  ]
  messages[4].links = [{ type: 'node', id: 'planner', label: '调用 Planner' }]
  messages[5].links = [{ type: 'approval', id: 'APR-012', label: 'Worker 03 请求写入审计摘要' }]
  const approval: S['Approval'] = {
    approvalId: 'APR-012',
    taskId: mainId,
    sessionId: 'nebula',
    nodeId: 'w3',
    engagementId: 'AUTH-048',
    engagementVersion: 3,
    version: 1,
    title: '写入审计摘要',
    initiator: 'Worker 03',
    scope: '本次任务归档目录',
    preview: '将已复核的资料清单保存为本次任务的审计摘要。',
    status: 'pending',
    createdAt: asOf,
    expiresAt: '2026-12-26T15:02:18+08:00',
    serverTime: asOf,
    result: null,
  }
  return {
    tasks,
    settings: initialSettings(),
    autoApprove: false,
    autoContinue: {} as Record<string, 'enabled' | 'pending'>,
    documents: structuredClone(documents),
    categories: [
      { categoryId: 'general', name: '通用资料', count: 0 },
      { categoryId: 'review', name: '复核经验', count: 0 },
      { categoryId: 'standards', name: '交付规范', count: 0 },
    ],
    revisions: Object.fromEntries(documents.map((d) => [d.documentId, [d.current]])) as Record<
      string,
      S['Revision'][]
    >,
    reports: {} as Record<string, S['ReportSnapshot'][]>,
    jobs: [] as { job: S['ReportJob']; started: number; fail: boolean }[],
    grantHistory: seedHistory(tasks),
    snapshots: Object.fromEntries(
      tasks.map((t) => [t.taskId, engagements.find((e) => e.engagementId === t.engagementId)!]),
    ),
    findings: findings.map((f): S['Finding'] =>
      f.status === 'candidate'
        ? structuredClone(f)
        : {
            ...f,
            version: 2,
            history: [
              {
                status: 'verified',
                note: '已对照归档清单核实该项差异。',
                actor: '资料组',
                reviewedAt: asOf,
                version: 2,
                evidenceIds: f.evidenceIds,
              },
            ],
          },
    ),
    collected: [] as { item: S['Evidence']; text: string }[],
    stars: {} as Record<string, { starred: boolean; version: number }>,
    receiptsByKey: {} as Record<string, { payload: string; result: unknown; status: number }>,
    sessions,
    messages,
    approvals: [approval, ...historyApprovals(approval)],
    readIds: [] as string[],
    clockOrigin: Date.now(),
    files: seedFiles(),
    configs: {} as Record<string, S['ResolvedConfig']>,
    sources: {} as Record<string, string>,
    created: {} as Record<string, string>,
    payloads: {} as Record<string, string>,
    receipts: {} as Record<string, S['TaskDetail']>,

    objectives: {} as Record<string, string>,
    requests: {} as Record<string, string>,
    activity: [] as S['Activity'][],
    turns: [] as S['Turn'][],
    // A small per-tab event journal lets the browser reconnect without running a command twice.
    events: [] as S['EventEnvelope'][],
    generations: [] as { turnId: string; started: number; answer: string; links: S['ResourceRef'][] }[],
  }
}
export type Workspace = ReturnType<typeof initialData>

// Seed facts and their source documents share the same local collection time.
export function sampleTime(group: number, index: number) {
  return new Date(Date.parse(asOf) - index * 60000 - group * 2 * 86400000 + 8 * 3600000)
    .toISOString()
    .replace('Z', '+08:00')
}
export const counts: Record<string, number> = { [mainId]: 36, [secondId]: 24, [thirdId]: 16 }
const issueNames = [
  '审计日志包含敏感字段',
  '隐私声明版本不一致',
  '会话有效期超出基线',
  '文档更新时间缺失',
  '归档目录命名不一致',
  '接口字段说明不完整',
  '变更记录待补充',
  '旧版文档仍有引用',
]
const levels: S['Finding']['severity'][] = [
  'high',
  'medium',
  'medium',
  'low',
  'low',
  'low',
  'info',
  'info',
]
export const findings: S['Finding'][] = issueNames.map((title, i) => ({
  title,
  findingId: 'F-00' + (i + 1),
  taskId: i < 5 ? mainId : i < 7 ? secondId : thirdId,
  status: i < 2 ? 'candidate' : 'verified',
  severity: levels[i],
  summary: [
    '归档日志的字段清单仍包含联系人列，当前脱敏规范要求只保留内部编号。',
    '归档页脚与资料清单标注了两个不同的隐私声明版本。',
    '会话设置快照的有效期超过本项目登记的基线。',
    '资料索引中部分文档没有最后更新时间。',
    '交付清单使用了两种目录命名格式。',
    '字段表有两项未填写用途说明。',
    '版本更新未附对应的修改摘要。',
    '历史参考资料仍指向已归档的旧版说明。',
  ][i],
  advice: [
    '核对字段保留规则，去除不必要的个人信息并复查归档样本。',
    '以已签发版本为准，统一页脚和清单中的版本标记。',
    '对照批准的会话策略，记录适用的有效期。',
    '补齐时间字段并重新核对索引。',
    '统一目录命名规范并更新清单。',
    '请资料负责人补充字段说明。',
    '为对应版本补充变更摘要。',
    '更新参考资料的版本引用。',
  ][i],
  evidenceIds: [['EV-034', 'EV-021', 'EV-027', 'EV-009', 'EV-003', 'API-012', 'API-011', 'DOC-006'][i]],
  version: 1,
  history: [],
  staleReportIds: [],
  createdAt: asOf,
}))

export const file: S['FileMeta'] = {
  name: '复核清单.md',
  mediaType: 'text/markdown',
  bytes: 1536,
  sha256: 'a'.repeat(64),
}
export const documents: S['Document'][] = [
  [
    '文档归档规范',
    'general',
    '归档 资料',
    '核对资料的日期、范围和版本。记录复核结论，并附上对应的证据编号。',
    '以任务编号建立归档目录，保留原始材料与后续修订。',
  ],
  [
    '审计摘要模板',
    'standards',
    '审计 摘要',
    '用一页说明评估范围、确认结论和待办事项。',
    '- 任务目标与授权期限\n- 已确认的发现与证据编号\n- 仍待核对的事项和跟进人',
  ],
  [
    '版本核对方法',
    'review',
    '复核 版本',
    '先核对来源和采集时间，再比较两次交付的有效版本。',
    '记录版本号、修订日期和差异原因，区分历史备份与现行资料。',
  ],
  [
    '资料脱敏规范',
    'standards',
    '脱敏 资料',
    '交付副本中应移除个人标识和无关的内部信息。',
    '检查文件正文、截图和元数据。复核后确认引用仍能定位到对应记录。',
  ],
  [
    '任务交付清单',
    'standards',
    '交付 清单',
    '确认报告版本、证据索引和授权范围一致。',
    '- 核对生成时间\n- 检查审批状态\n- 标明未决事项',
  ],
  [
    '复核记录模板',
    'review',
    '复核 记录',
    '说明证据能否支持当前判断，区分事实和待验证内容。',
    '记录复核人、日期、证据编号、结论与理由。',
  ],
  [
    '协作与审批流程',
    'general',
    '协作 审批',
    '明确审批请求所属任务，核对范围和截止时间。',
    '审批完成后回查处理记录，避免把审批结果与任务状态混淆。',
  ],
  [
    '报告编写约定',
    'standards',
    '报告 交付',
    '分开呈现已验证、待验证与已驳回的发现。',
    '以同一版本导出正文与结构化数据。结论变化时生成新版本，保留旧版供复查。',
  ],
].map(([title, categoryId, tags, summary, body], i) => {
  const documentId = 'doc-' + (i + 1)
  return {
    documentId,
    version: 1,
    current: {
      title,
      documentId,
      revision: 1,
      categoryId,
      tags: tags.split(' '),
      body: summary + '\n\n## 注意事项\n\n' + body,
      sources: [],
      createdAt: asOf,
      restoredFrom: null,
    },
    starred: false,
    archived: false,
    referencedBy: [],
    updatedAt: asOf,
  }
})

export function todos(
  { approvals, tasks, findings }: Workspace,
  grants: S['Engagement'][],
): S['Todo'][] {
  const rows: S['Todo'][] = []
  for (const a of approvals
    .filter((a) => a.status === 'pending')
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt))) {
    rows.push({
      kind: 'approval',
      title: a.title + ' · ' + tasks.find((t) => t.taskId === a.taskId)?.name,
      target: {
        type: 'approval',
        id: a.approvalId,
        label: a.approvalId + ' · ' + a.initiator + ' · ' + a.expiresAt.slice(11, 16) + ' 截止',
      },
      dueAt: a.expiresAt,
    })
  }
  for (const f of findings.filter((f) => f.status === 'candidate')) {
    rows.push({
      kind: 'finding',
      title: f.title,
      target: {
        type: 'finding',
        id: f.findingId,
        label: f.findingId + ' · 待验证 · ' + (f.severity === 'high' ? '高危' : '中危'),
      },
      dueAt: null,
    })
  }
  for (const e of grants.filter((x) => x.status === 'expiring'))
    rows.push({
      kind: 'expiry',
      title: e.name,
      target: {
        type: 'engagement',
        id: e.engagementId,
        label: '授权将于 ' + e.validTo.slice(5).replace('-', '/') + ' 到期',
      },
      dueAt: null,
    })
  return rows
}
export type StoredFile = S['Attachment'] & { preview: S['Preview'] }
function seedFiles(): StoredFile[] {
  return ['复核清单.md', '开放平台接口清单.xlsx', '评估范围说明.pdf', '文档基线摘要.txt'].map(
    (name, i) => ({
      attachmentId: 'file-0' + (i + 2),
      sessionId: i === 3 ? 'docs' : 'nebula',
      version: 1,
      createdAt: asOf,
      taskIds: [[mainId], [secondId], [], [thirdId]][i],
      file: {
        ...file,
        name,
        bytes: [1536, 69632, 290816, 860][i],
        mediaType: [
          'text/markdown',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/pdf',
          'text/plain',
        ][i],
      },
      preview: {
        state: 'ready',
        text: [
          '# 复核清单\n\n核对资料范围、登记版本和审计摘要。\n确认后将已复核材料归档。',
          '开放平台接口清单（摘要）\n字段名称、说明、维护人、最近复核日期。',
          '评估范围说明（节选）\n仅整理预发布环境的已有记录，排除生产环境。',
          '文档基线摘要\n核对已归档资料的变更记录。',
        ][i],
        truncated: i === 1 || i === 2,
        reason: null,
      },
    }),
  )
}
function historyApprovals(base: S['Approval']): S['Approval'][] {
  return ['保存配置对照表', '导出原始日志', '更新文档清单', '生成附件索引', '保存复核备忘'].map(
    (title, i) => {
      const status = (['approved', 'denied', 'approved', 'expired', 'approved'] as const)[i]
      const approved = status === 'approved',
        expired = status === 'expired'
      const createdAt =
        [
          '2026-12-26T14:15',
          '2026-12-26T14:10',
          '2026-12-24T16:21',
          '2026-12-24T15:33',
          '2026-12-22T16:00',
        ][i] + ':00+08:00'
      const expiresAt = new Date(Date.parse(createdAt) + 1800000).toISOString()
      return {
        ...base,
        approvalId: 'APR-' + String(11 - i).padStart(3, '0'),
        title,
        createdAt,
        expiresAt,
        version: 2,
        status,
        taskId: i < 2 ? mainId : i < 4 ? secondId : thirdId,
        sessionId: i === 4 ? 'docs' : 'nebula',
        engagementId: i === 4 ? 'AUTH-039' : 'AUTH-048',
        engagementVersion: i === 4 ? 2 : 3,
        preview: '申请将「' + title + '」的结果保存到本次资料目录。',
        nodeId: 'w2',
        initiator: 'Worker 02',
        result: {
          actor: expired ? null : '操作员',
          source: expired ? 'timeout' : 'operator',
          decidedAt: expired ? expiresAt : new Date(Date.parse(createdAt) + 120000).toISOString(),
          note: expired ? null : approved ? '范围已核对。' : '请先移除不需要的字段。',
          effect: approved ? '已确认该步骤' : '已跳过该步骤',
        },
      }
    },
  )
}
export const options: S['CreateOptions'] = {
  defaults: config,
  models: ['DeepSeek Chat', 'Qwen3 32B', 'Qwen3 8B'].map((label, i) => ({
    modelId: ['local.a', 'local.b', 'local.c'][i],
    providerId: 'local',
    label,
    available: true,
    reason: null,
  })),
  bounds: { min: { workers: 1, turns: 3, calls: 1 }, max: { workers: 8, turns: 1000, calls: 10000 } },
  engagements: [
    ...engagements.map((snapshot) => ({ snapshot, usable: true, reason: null })),
    {
      snapshot: {
        ...engagements[0],
        name: '历史资料归档',
        version: 1,
        engagementId: 'AUTH-017',
        validFrom: '2026-10-01',
        validTo: '2026-10-31',
      },
      usable: false,
      reason: '已过期',
    },
  ],
  kinds: ['general', 'web', 'code_audit', 'forensics', 'reverse', 'crypto', 'pwn', 'misc'],
}
function seedHistory(tasks: Task[]) {
  const history: S['EngagementChange'][] = []
  const seeds: S['EngagementSnapshot'][] = [
    ...options.engagements.map((a) => a.snapshot),
    {
      ...engagements[1],
      engagementId: 'AUTH-051',
      version: 1,
      name: '季度文档交付复核',
      validFrom: '2026-12-29',
      validTo: '2027-01-18',
      scope: '季度交付材料与归档清单',
    },
    {
      ...engagements[1],
      engagementId: 'AUTH-024',
      version: 1,
      name: '协作资料归档',
      validFrom: '2026-12-06',
      validTo: '2027-01-10',
      scope: '项目资料室 · 归档副本',
    },
  ]
  for (const g of seeds) {
    const initial: S['Engagement'] = {
      ...g,
      version: 1,
      owner: g.policy === 'read_only' ? '资料组' : '项目组',
      target: g.scope,
      taskIds: [],
      updatedAt: g.validFrom + 'T09:00:00+08:00',
      status: 'active',
      usable: true,
      reason: null,
    }
    if (g.version > 1) initial.exclusions = []
    if (g.version === 3) initial.policy = 'read_only'
    if (g.engagementId === 'AUTH-051')
      Object.assign(initial, {
        updatedAt: '2026-12-25T09:00:00+08:00',
        status: 'scheduled',
        usable: false,
        reason: '尚未生效',
      })
    history.push({
      action: 'created',
      actor: initial.owner,
      snapshot: initial,
      occurredAt: initial.updatedAt,
    })
    for (let version = 2; version <= g.version; version++) {
      const occurredAt =
        new Date(Date.parse(initial.updatedAt) + 86400000 * (version - 1)).toISOString().slice(0, 10) +
        'T10:30:00+08:00'
      history.unshift({
        action: 'edited',
        actor: initial.owner,
        snapshot: {
          ...initial,
          ...g,
          version,
          updatedAt: occurredAt,
          policy: version === g.version ? g.policy : initial.policy,
          taskIds:
            version === g.version
              ? tasks.filter((t) => t.engagementId === g.engagementId).map((t) => t.taskId)
              : [],
        },
        occurredAt,
      })
    }
    if (g.engagementId === 'AUTH-024')
      history.unshift({
        action: 'disabled',
        actor: '资料组',
        snapshot: {
          ...initial,
          version: 2,
          status: 'disabled',
          usable: false,
          reason: '已停用',
          updatedAt: asOf,
        },
        occurredAt: asOf,
      })
  }
  return history
}
export function initialSettings(): S['Settings'] {
  return structuredClone({
    version: 1,
    defaultsVersion: 1,
    updatedAt: asOf,
    defaults: config.budget,
    providers: [
      {
        providerId: 'local',
        name: '本地示例',
        protocol: 'openai_compatible',
        endpoint: 'https://models.example.test/v1',
        credentialRef: null,
        enabled: true,
        models: options.models.map((m) => ({
          modelId: m.modelId,
          name: m.label,
          remoteName: m.modelId,
          enabled: true,
        })),
      },
    ],
    allocation: {
      mode: 'shared',
      assignment: { shared: 'local.a', ...config.models },
      options: { shared: config.parameters.pi, ...config.parameters },
    },
    preferences: {
      start: 'dash',
      motion: true,
      chatOpen: true,
      recents: true,
      shortcut: 'enter',
      notifyExpiry: true,
      notifyIssue: true,
      notifyReview: true,
      badge: true,
    },
  } satisfies S['Settings'])
}
