import { cache } from './client'

// Wait for the snapshot that was already in flight when this event arrived.
// In particular, fetching an older node page must not overwrite a live append.
export async function pending(...queryKey: string[]) {
  const query = cache.getQueryCache().find({ queryKey })
  if (query?.state.fetchStatus === 'fetching') await query.promise?.catch(() => undefined)
}

// Merging one resource cannot make an invalidated list or detail complete again.
// Keep the refresh scheduled for its next visit, even after another event arrives.
export function patch<T>(queryKey: string[], update: T | ((old: T | undefined) => T | undefined)) {
  const query = cache.getQueryCache().find({ queryKey })
  if (!query) return
  const stale = query.state.isInvalidated
  cache.setQueryData<T>(queryKey, update)
  if (stale) query.invalidate()
}
