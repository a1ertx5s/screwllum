import { readLocal, writeLocal } from './workspace'
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { mockMode, type S } from './client'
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
    {
      name: mockMode ? 'screwllum.drafts' : 'screwllum.live.drafts',
      storage: createJSONStorage(() => sessionStorage),
    },
  ),
)

// Keep unsent messages when an existing live tab upgrades to the shared composer.
export function importLiveDraft(sessionId: string, taskId = 'session') {
  const scope = sessionId + ':' + taskId
  const { drafts, edit } = useDrafts.getState()
  if (drafts[scope] !== undefined) return
  const oldKey = 'live-chat.' + sessionId + '.' + taskId
  const old = readLocal<{ text: string; ids: string[]; reply?: { id: string } } | null>(oldKey, null)
  if (typeof old?.text !== 'string' || !Array.isArray(old.ids)) return
  edit(scope, { text: old.text, attachmentIds: old.ids, replyTo: old.reply?.id })
  writeLocal(oldKey, null)
}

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
