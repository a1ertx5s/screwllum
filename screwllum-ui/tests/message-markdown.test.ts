import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MessageMarkdown } from '../src/components/MessageMarkdown'

const render = (text: string, streaming = false) =>
  renderToStaticMarkup(createElement(MessageMarkdown, { text, streaming }))

describe('AI message Markdown', () => {
  it('renders a partial reply and highlights a completed code fence without changing its language', () => {
    const fragment = '### 资料清单\n\n1. **核对**\n2. 汇总\n\n```js\nconst count = 2'
    const partial = render(fragment, true)
    expect(partial).toContain('live-reply')
    expect(partial).toContain('<h3>资料清单</h3>')
    expect(partial).toContain('<ol>')
    expect(partial).toContain('<strong>核对</strong>')
    expect(partial).toContain('const count = 2')
    expect(partial).not.toContain('hljs-keyword')
    const complete = render(fragment + '\n```')
    expect(complete).toContain('hljs-keyword')
    expect(complete).toContain('language-js')
    expect(complete).not.toContain('live-reply')
  })
  it('keeps unknown code languages readable and treats embedded markup as text', () => {
    const body = render('```unknown-example\n<div>**example**</div>\n```')
    expect(body).toContain('&lt;div&gt;**example**&lt;/div&gt;')
    expect(body).toContain('复制代码')
  })
  it('allows web links only and never embeds remote media or raw HTML', () => {
    const html = render(
      [
        '[文档](https://example.test/docs) [跳转](#/tasks) [脚本](javascript:alert%281%29)',
        '![图](https://example.test/pixel) <iframe src="/"></iframe>',
        '<script>alert(1)</script>',
      ].join('\n\n'),
    )
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(html).toContain('href="https://example.test/docs"')
    expect(html).not.toMatch(/<img|<iframe|<script|javascript:|pixel/)
  })
})
