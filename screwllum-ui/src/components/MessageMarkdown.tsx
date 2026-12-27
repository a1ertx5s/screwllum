import { isValidElement, memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import '../styles/message-markdown.css'

function CodeBlock({ children }: { children?: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null)
  const [feedback, setFeedback] = useState('')
  const language = isValidElement<{ className?: string }>(children)
    ? children.props.className?.match(/(?:^|\s)language-(\S+)/)?.[1]
    : undefined
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(''), 2000)
    return () => window.clearTimeout(timer)
  }, [feedback])

  async function copy() {
    const el = pre.current
    if (!el) return
    try {
      // The Markdown renderer inserts a final newline for fenced code.
      await navigator.clipboard.writeText((el.textContent ?? '').replace(/\n$/, ''))
      setFeedback('已复制')
    } catch {
      window.getSelection()?.selectAllChildren(el)
      setFeedback('请手动复制')
    }
  }

  return (
    <div className="md-code">
      <div className="apart">
        <span className="truncate">{language || '代码'}</span>
        <button type="button" className="row" onClick={copy} aria-label="复制代码">
          {feedback === '已复制' ? <Check /> : <Copy />}
          <span aria-live="polite">{feedback || '复制'}</span>
        </button>
      </div>
      <pre ref={pre}>{children}</pre>
    </div>
  )
}

const components: Components = {
  pre: CodeBlock,
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  // Do not load model-provided assets or let links change the workspace route.
  img: ({ alt }) => <span className="md-image">〔图片 · {alt || '未加载'}〕</span>,
  a: ({ href, title, children }) =>
    href && /^https?:\/\//i.test(href) ? (
      <a href={href} title={title} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
}

// Reuse the language registry across replies. Highlight only after the last delta.
const highlight = rehypeHighlight()
const codePlugins = [() => highlight]

// Only the changing reply should be re-parsed when SSE appends a delta.
export const MessageMarkdown = memo(function MessageMarkdown({
  text,
  streaming = false,
}: {
  text: string
  streaming?: boolean
}) {
  return (
    <div className={'message-markdown' + (streaming ? ' live-reply' : '')}>
      <Markdown
        skipHtml
        remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
        rehypePlugins={streaming ? [] : codePlugins}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  )
})
