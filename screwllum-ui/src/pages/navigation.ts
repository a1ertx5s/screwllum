import {
  BookOpen,
  ClipboardList,
  Database,
  FileText,
  Flag,
  Inbox,
  LayoutGrid,
  MessageSquareText,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Server,
  HardDrive,
  PanelsTopLeft,
  Bell,
  Network,
} from 'lucide-react'
export const navigation = [
  ['dash', '工作台', LayoutGrid],
  ['sessions', 'AI 会话', MessageSquareText],
  ['tasks', '任务中心', ClipboardList],
  ['access', '授权管理', ShieldCheck],
  ['reviews', '审批中心', Inbox],
  ['library', '证据库', Database],
  ['issues', '安全发现', Flag],
  ['wiki', '知识库', BookOpen],
  ['reports', '报告中心', FileText],
  ['settings', '系统设置', Settings2],
] as const

export const sections = [
  ['models', '模型分配', Network],
  ['providers', '模型服务商', Server],
  ['defaults', '任务默认值', SlidersHorizontal],
  ['notifications', '通知偏好', Bell],
  ['interface', '界面与对话', PanelsTopLeft],
  ['data', '数据管理', HardDrive],
] as const
export const settingsLabels: Record<string, string> = Object.fromEntries(
  sections.map(([k, label]) => [k, label]),
)
