import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { S } from './client'
export type Draft = {
  citations?: (S['CiteInput'] & { title: string })[]
  text: string
  replyTo?: string
  attachmentIds: string[]
}
type Drafts = {
  drafts: Record<string, Draft | string>
  edit: (key: string, value: Partial<Draft>) => void
}
export function draftValue(entry?: Draft | string): Draft {
  return typeof entry === 'string'
    ? { text: entry, attachmentIds: [] }
    : (entry ?? { text: '', attachmentIds: [] })
}
export const useDrafts = create<Drafts>()(
  persist(
    (set) => ({
      drafts: {},
      edit: (key, value) =>
        set((s) => ({ drafts: { ...s.drafts, [key]: { ...draftValue(s.drafts[key]), ...value } } })),
    }),
    { name: 'screwllum.drafts', storage: createJSONStorage(() => sessionStorage) },
  ),
)

export function addCitation(scope: string, rev: S['Revision']) {
  const { edit, drafts } = useDrafts.getState()
  const refs = draftValue(drafts[scope]).citations ?? []
  edit(scope, {
    citations: [
      ...refs.filter((r) => r.documentId !== rev.documentId),
      { title: rev.title, documentId: rev.documentId, revision: rev.revision },
    ],
  })
}
