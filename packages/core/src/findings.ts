export const FINDING_SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

export const FINDING_STATUSES = ['candidate', 'verified', 'rejected'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const FINDING_VERDICTS = ['verified', 'rejected'] as const;
export type FindingVerdict = (typeof FINDING_VERDICTS)[number];

export interface FindingRecord {
  id: string;
  taskId: string;
  title: string;
  summary: string;
  severity: FindingSeverity;
  vulnClass: string | null;
  goalId: string | null;
  status: FindingStatus;
  evidenceRefs: string[];
  factRefs: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface FindingVerificationRecord {
  id: string;
  findingId: string;
  taskId: string;
  verdict: FindingVerdict;
  note: string;
  evidenceRefs: string[];
  verifiedBy: string;
  createdAt: string;
}
