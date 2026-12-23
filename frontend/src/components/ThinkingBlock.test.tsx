import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ThinkingBlock } from './ThinkingBlock'

describe('ThinkingBlock', () => {
  it('思考过程中默认展开并显示内容', () => {
    const html = renderToStaticMarkup(<ThinkingBlock reasoning="先分析问题" live defaultOpen />)
    expect(html).toContain('已深度思考')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('先分析问题')
    expect(html).toContain('thinking-live')
  })

  it('正文开始后默认折叠为一行摘要', () => {
    const html = renderToStaticMarkup(<ThinkingBlock reasoning="先分析问题" defaultOpen={false} />)
    expect(html).toContain('已深度思考')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('先分析问题')
  })

  it('没有思考内容时不渲染', () => {
    expect(renderToStaticMarkup(<ThinkingBlock reasoning="" />)).toBe('')
  })
})
