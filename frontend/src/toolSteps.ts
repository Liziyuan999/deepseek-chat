import type { ToolAction, ToolEvent } from './types'

function actionKey(action: ToolAction): string {
  if (action.type === 'search') return `search:${action.queries.join('|')}`
  if (action.type === 'find_in_page') return `find:${action.url}:${action.pattern ?? ''}`
  return `${action.type}:${action.url}`
}

/** 把同一步骤、同一动作的开始与完成事件合并成一条进度。 */
export function mergeToolEvent(events: ToolEvent[], next: ToolEvent): ToolEvent[] {
  const key = actionKey(next.action)
  const index = events.findIndex(
    (item) => item.step === next.step && actionKey(item.action) === key,
  )
  if (index === -1) return [...events, next]
  const merged: ToolEvent = {
    ...events[index]!,
    ...next,
    action: next.action ?? events[index]!.action,
  }
  return events.map((item, i) => (i === index ? merged : item))
}

/** 从历史消息保存的 server_tool_calls 还原出搜索步骤，刷新页面后仍可展示来源。 */
export function toolsFromHistory(toolCalls: unknown): ToolEvent[] {
  if (!Array.isArray(toolCalls)) return []
  const events: ToolEvent[] = []
  toolCalls.forEach((step, stepIndex) => {
    if (!step || typeof step !== 'object') return
    const record = step as { index?: unknown; calls?: unknown }
    const stepNo = typeof record.index === 'number' ? record.index : stepIndex
    if (!Array.isArray(record.calls)) return
    for (const call of record.calls) {
      if (!call || typeof call !== 'object') continue
      const entry = call as Record<string, unknown>
      const action = entry.action
      if (!action || typeof action !== 'object') continue
      const type = (action as { type?: unknown }).type
      if (typeof type !== 'string') continue
      const event: ToolEvent = {
        step: stepNo,
        status: 'completed',
        action: action as ToolAction,
      }
      if (Array.isArray(entry.sources)) event.sources = entry.sources as ToolEvent['sources']
      if (entry.page && typeof entry.page === 'object') event.page = entry.page as ToolEvent['page']
      if (entry.status === 'failed') event.error = entry.error ?? { code: 'failed' }
      events.push(event)
    }
  })
  return events
}

export { actionKey }
