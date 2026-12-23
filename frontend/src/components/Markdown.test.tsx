import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

function render(content: string): string {
  return renderToStaticMarkup(<Markdown content={content} />)
}

describe('Markdown', () => {
  it('渲染 GFM 表格、删除线和任务列表', () => {
    const html = render(
      '| 列 | 值 |\n| --- | --- |\n| a | b |\n\n~~删除~~\n\n- [x] 完成\n- [ ] 未完成',
    )
    expect(html).toContain('<table>')
    expect(html).toContain('<del>删除</del>')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('checked=""')
  })

  it('代码块带高亮和复制按钮，未闭合的代码围栏也能渲染', () => {
    const closed = render('```js\nconst a = 1\n```')
    expect(closed).toContain('md-code')
    expect(closed).toContain('复制')
    expect(closed).toContain('hljs-keyword')
    expect(closed).toContain('<span class="md-code-lang">js</span>')

    const unclosed = render('说明文字\n\n```python\nprint("hi")\n')
    expect(unclosed).toContain('md-code')
    expect(unclosed).toContain('<span class="md-code-lang">python</span>')
    expect(unclosed).not.toContain('```')
  })

  it('不渲染原始 HTML', () => {
    const html = render('<script>alert(1)</script>\n\n<b>加粗</b>')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('只允许 http、https、mailto 链接', () => {
    const html = render('[坏链接](javascript:alert(1)) [站内](/relative) [好链接](https://example.com)')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('/relative')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })
})
