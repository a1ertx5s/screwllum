import { requestId, localApi, ApiError, mockMode, mutationHeaders, unwrap, type Live } from './client'
import { readLocal, writeLocal } from './workspace'

// A lost receipt may still represent a successful write. Reuse the key on a
// manual retry, including after a reload. A new decision/version gets a fresh key.
export async function resultWrite<T>(
  scope: string,
  input: unknown,
  send: (header: { 'Idempotency-Key': string }) => Promise<T>,
) {
  if (mockMode) return send(mutationHeaders())
  if (!localApi && !navigator.onLine) throw new Error('网络离线，操作未提交。恢复连接后请重新确认。')
  const key = 'live-result.' + scope
  const signature = JSON.stringify(input)
  const saved = readLocal<{ signature: string; id: string; time: number } | null>(key, null)
  const pending =
    saved?.signature === signature && Date.now() - saved.time < 86400000
      ? saved
      : { signature, id: requestId(), time: Date.now() }
  writeLocal(key, pending)
  try {
    const result = await send({ 'Idempotency-Key': pending.id })
    writeLocal(key, null)
    return result
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) writeLocal(key, null)
    throw e
  }
}

export async function downloadFile(
  request: Promise<
    { response: Response; data: Blob; error?: never } | { response: Response; error: Live['Problem'] }
  >,
) {
  const result = await request
  const blob = await unwrap(Promise.resolve(result))
  if (mockMode) return blob
  const disposition = result.response.headers.get('Content-Disposition') ?? ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  let name = /filename="([^"]+)"/i.exec(disposition)?.[1]
  if (encoded) {
    try {
      name = decodeURIComponent(encoded)
    } catch {
      /* Fall back to the ASCII filename. */
    }
  }
  return name ? new File([blob], name.replace(/[/\\\x00-\x1f]/g, '_'), { type: blob.type }) : blob
}
