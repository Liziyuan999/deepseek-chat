import { useState } from 'react'
import './ThinkingBlock.css'

interface ThinkingBlockProps {
  reasoning: string
  /** 正在逐字输出思考内容时显示动态提示 */
  live?: boolean
  /** 首次挂载时是否展开；正文开始输出后由父组件重新挂载以达到默认折叠 */
  defaultOpen?: boolean
}

/** 助手气泡上方的可折叠「已深度思考」区块。 */
export function ThinkingBlock({ reasoning, live = false, defaultOpen = true }: ThinkingBlockProps) {
  const [open, setOpen] = useState(defaultOpen)

  if (!reasoning) return null

  return (
    <div className={`thinking${open ? ' thinking-open' : ''}`}>
      <button
        type="button"
        className="thinking-head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="thinking-icon" aria-hidden="true">
          ✦
        </span>
        <span className="thinking-label">已深度思考</span>
        {live && <span className="thinking-live" aria-hidden="true" />}
        <span className="thinking-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && <div className="thinking-content">{reasoning}</div>}
    </div>
  )
}
