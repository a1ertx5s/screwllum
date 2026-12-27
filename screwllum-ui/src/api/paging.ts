// Resolve server cursors before grouping tasks by session or applying local filters.
export async function choices<T>(
  read: (cursor?: string) => Promise<{ items: T[]; nextCursor: string | null; total: number }>,
) {
  const page = await read()
  const items = [...page.items]
  let cursor = page.nextCursor
  while (cursor) {
    const next = await read(cursor)
    items.push(...next.items)
    cursor = next.nextCursor
  }
  return { items, total: page.total, nextCursor: null }
}
