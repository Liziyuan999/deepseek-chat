import type { ToolEvent } from '../types'
import { actionKey } from '../toolSteps'
import './ToolSteps.css'

/** 只展示 http、https 链接，避免把 javascript: 之类的地址渲染成可点击链接。 */
function safeHref(url: unknown): string | null {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim()) ? url.trim() : null
}

function describe(event: ToolEvent): { running: string; done: string } {
  const action = event.action
  switch (action.type) {
    case 'search': {
      const queries = action.queries.join('、')
      return { running: `正在搜索「${queries}」`, done: `已搜索「${queries}」` }
    }
    case 'open_page':
      return { running: `正在打开网页 ${action.url}`, done: '已打开网页' }
    case 'find_in_page':
      return {
        running: `正在网页中查找「${action.pattern ?? ''}」`,
        done: `已查找「${action.pattern ?? ''}」`,
      }
    case 'read_link':
      return { running: `正在阅读网页 ${action.url}`, done: '已阅读网页' }
    default:
      return { running: '正在检索', done: '检索完成' }
  }
}

interface ToolStepsProps {
  tools: ToolEvent[]
  /** 还有步骤正在进行中 */
  live?: boolean
}

/** 助手气泡上方展示联网搜索的步骤与来源卡片。 */
export function ToolSteps({ tools, live = false }: ToolStepsProps) {
  if (tools.length === 0) return null
  const lastIndex = tools.length - 1

  return (
    <div className="tools" aria-label="联网搜索过程">
      {tools.map((event, index) => {
        const pending = event.status === 'started' && live && index === lastIndex
        const failed = event.status === 'completed' && Boolean(event.error)
        const text = describe(event)
        const heading = event.status === 'completed' && !failed ? text.done : text.running
        const pageUrl = safeHref(event.page?.url)
        return (
          <div key={`${event.step}-${index}-${actionKey(event.action)}`} className="tool-step">
            <div className="tool-line">
              <span className="tool-icon" aria-hidden="true">
                {pending ? (
                  <span className="tool-spinner" />
                ) : failed ? (
                  '✕'
                ) : (
                  '✓'
                )}
              </span>
              <span className="tool-text">{failed ? `${text.done}失败` : heading}</span>
              {event.error?.code && <span className="tool-error">{event.error.code}</span>}
            </div>
            {event.page && (event.page.title || pageUrl) && (
              <p className="tool-page">
                {pageUrl ? (
                  <a href={pageUrl} target="_blank" rel="noopener noreferrer">
                    {event.page.title || pageUrl}
                  </a>
                ) : (
                  event.page.title
                )}
              </p>
            )}
            {event.sources && event.sources.length > 0 && (
              <ul className="tool-sources">
                {event.sources.map((source, sourceIndex) => {
                  const href = safeHref(source.url)
                  return (
                    <li key={`${source.url}-${sourceIndex}`} className="tool-source">
                      {href ? (
                        <a
                          className="tool-source-link"
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={source.title ?? source.url}
                        >
                          <span className="tool-source-title">{source.title || source.url}</span>
                          {source.site_name && (
                            <span className="tool-source-site">{source.site_name}</span>
                          )}
                        </a>
                      ) : (
                        <span className="tool-source-title">{source.title || source.url}</span>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
    </div>
  )
}
