import { useEffect, useState } from 'react'
export function useCursor(key = '', onChange?: () => void) {
  const [state, update] = useState<{ key: string; history: string[] }>({ key, history: [] })
  useEffect(() => {
    update((prev) => (prev.key === key ? prev : { key, history: [] }))
  }, [key])
  const history = state.key === key ? state.history : []
  function set(history: string[]) {
    update({ key, history })
    onChange?.()
  }
  return {
    cursor: history.at(-1),
    reset: () => set([]),
    controls: (next: string | null) =>
      history.length || next ? (
        <div className="apart live-pages">
          <button
            type="button"
            className="btn"
            disabled={!history.length}
            onClick={() => set(history.slice(0, -1))}
          >
            上一页
          </button>
          <small>第 {history.length + 1} 页</small>
          <button
            type="button"
            className="btn"
            disabled={!next}
            onClick={() => next && set([...history, next])}
          >
            下一页
          </button>
        </div>
      ) : null,
  }
}
