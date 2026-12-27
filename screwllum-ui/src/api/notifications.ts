import { mutationHeaders, unwrap, web, type Live } from './client'
import { choices } from './paging'

// A read receipt changes the unread cursor offsets. Snapshot the matching IDs
// before the first write, and never mark hidden notification kinds as read.
async function visibleNotifications(hidden: string[], unread?: boolean, signal?: AbortSignal) {
  const page = await choices((cursor) =>
    unwrap(
      web.GET('/notifications', {
        params: { query: { limit: 100, cursor, unread: unread || undefined } },
        signal,
      }),
    ),
  )
  const items = page.items.filter((n) => !hidden.includes(n.kind))
  return {
    items,
    total: items.length,
    unreadCount: items.filter((n) => !n.read).length,
    nextCursor: null,
  }
}
export function loadNotifications(
  signal: AbortSignal,
  hidden: string[],
  unread?: boolean,
  cursor?: string,
) {
  if (hidden.length) return visibleNotifications(hidden, unread, signal)
  return unwrap(
    web.GET('/notifications', { params: { query: { unread: unread || undefined, cursor } }, signal }),
  )
}
export async function readNotifications(
  target: string[] | 'all',
  hidden: string[],
): Promise<Live['ReadResult']> {
  const ids =
    target === 'all'
      ? (await visibleNotifications(hidden, true)).items.map((n) => n.notificationId)
      : target
  let unreadCount = 0
  const notificationIds: string[] = []
  for (let offset = 0; offset < ids.length; offset += 100) {
    const result = await unwrap(
      web.POST('/notifications/read', {
        params: { header: mutationHeaders() },
        body: { notificationIds: ids.slice(offset, offset + 100) },
      }),
    )
    notificationIds.push(...result.notificationIds)
    unreadCount = result.unreadCount
  }
  return { notificationIds, unreadCount }
}
