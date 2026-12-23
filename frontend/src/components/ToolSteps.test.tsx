import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { mergeToolEvent, toolsFromHistory } from '../toolSteps'
import type { ToolEvent } from '../types'
import { ToolSteps } from './ToolSteps'

const SEARCH_ACTION = { type: 'search' as const, queries: ['2026 诺贝尔物理学奖'] }
const SOURCES = [
  {
    url: 'https://example.com/news',
    title: '2026 年诺贝尔物理学奖揭晓',
    site_name: 'Example News',
  },
]

describe('ToolSteps', () => {
  it('搜索进行中显示正在搜索', () => {
    const html = renderToStaticMarkup(
      <ToolSteps tools={[{ step: 0, status: 'started', action: SEARCH_ACTION }]} live />,
    )
    expect(html).toContain('正在搜索「2026 诺贝尔物理学奖」')
    expect(html).toContain('tool-spinner')
  })

  it('搜索完成后展示来源卡片并在新窗口打开', () => {
    const html = renderToStaticMarkup(
      <ToolSteps
        tools={[{ step: 0, status: 'completed', action: SEARCH_ACTION, sources: SOURCES }]}
        live
      />,
    )
    expect(html).toContain('已搜索「2026 诺贝尔物理学奖」')
    expect(html).toContain('2026 年诺贝尔物理学奖揭晓')
    expect(html).toContain('Example News')
    expect(html).toContain('href="https://example.com/news"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('tool-spinner')
  })

  it('过滤非 http 链接并显示失败状态', () => {
    const html = renderToStaticMarkup(
      <ToolSteps
        tools={[
          {
            step: 0,
            status: 'completed',
            action: { type: 'open_page', url: 'javascript:alert(1)' },
            error: { code: 'timeout' },
          },
        ]}
      />,
    )
    expect(html).not.toContain('href="javascript:')
    expect(html).toContain('timeout')
  })
})

describe('mergeToolEvent / toolsFromHistory', () => {
  it('同一步骤同一动作的完成事件覆盖开始事件', () => {
    const started: ToolEvent = { step: 0, status: 'started', action: SEARCH_ACTION }
    const completed: ToolEvent = {
      step: 0,
      status: 'completed',
      action: SEARCH_ACTION,
      sources: SOURCES,
    }
    const events = mergeToolEvent(mergeToolEvent([], started), completed)
    expect(events).toHaveLength(1)
    expect(events[0]!.status).toBe('completed')
    expect(events[0]!.sources).toEqual(SOURCES)
  })

  it('从历史 server_tool_calls 还原搜索步骤', () => {
    const tools = toolsFromHistory([
      {
        index: 0,
        calls: [{ index: 0, action: SEARCH_ACTION, status: 'completed', sources: SOURCES }],
      },
      {
        index: 1,
        calls: [{ index: 0, action: { type: 'read_link', url: 'https://example.com/a' }, status: 'failed' }],
      },
    ])
    expect(tools).toHaveLength(2)
    expect(tools[0]).toMatchObject({ step: 0, status: 'completed', sources: SOURCES })
    expect(tools[1]).toMatchObject({ step: 1, error: { code: 'failed' } })
    expect(toolsFromHistory(null)).toEqual([])
  })
})
