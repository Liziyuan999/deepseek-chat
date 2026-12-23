import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Conversation } from '../types'
import './Sidebar.css'

interface SidebarProps {
  conversations: Conversation[]
  /** 当前打开的会话；null 表示处于“新会话”状态。 */
  activeId: number | null
  username: string
  /** 生成回答期间锁定会话切换，避免丢失正在输出的内容。 */
  busy?: boolean
  onSelect: (conversation: Conversation) => void
  onNew: () => void
  onRename: (id: number, title: string) => Promise<void>
  onDelete: (conversation: Conversation) => void
}

const UNTITLED = '新会话'

export function Sidebar({
  conversations,
  activeId,
  username,
  busy = false,
  onSelect,
  onNew,
  onRename,
  onDelete,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<number | null>(null)

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="sidebar-brand">
          <svg viewBox="0 0 64 64" width="26" height="26" aria-hidden="true">
            <rect width="64" height="64" rx="14" fill="currentColor" />
            <path
              d="M17 18h30a5 5 0 0 1 5 5v16a5 5 0 0 1-5 5H30l-9 8v-8h-4a5 5 0 0 1-5-5V23a5 5 0 0 1 5-5z"
              fill="#fff"
            />
          </svg>
          <span>DeepSeek</span>
        </div>
        <button type="button" className="sidebar-new" disabled={busy} onClick={onNew}>
          ＋ 新会话
        </button>
      </div>

      <nav className="sidebar-list" aria-label="会话列表">
        {conversations.length === 0 && <p className="sidebar-empty">还没有会话，发送第一条消息开始对话</p>}
        {conversations.map((conversation) => (
          <ConversationItem
            key={conversation.id}
            conversation={conversation}
            active={conversation.id === activeId}
            busy={busy}
            editing={conversation.id === editingId}
            onStartEdit={() => setEditingId(conversation.id)}
            onEndEdit={() => setEditingId(null)}
            onSelect={() => onSelect(conversation)}
            onRename={onRename}
            onDelete={() => onDelete(conversation)}
          />
        ))}
      </nav>

      <div className="sidebar-foot">
        <span className="sidebar-user" title={username}>
          {username}
        </span>
      </div>
    </aside>
  )
}

interface ConversationItemProps {
  conversation: Conversation
  active: boolean
  busy: boolean
  editing: boolean
  onStartEdit: () => void
  onEndEdit: () => void
  onSelect: () => void
  onRename: (id: number, title: string) => Promise<void>
  onDelete: () => void
}

function ConversationItem({
  conversation,
  active,
  busy,
  editing,
  onStartEdit,
  onEndEdit,
  onSelect,
  onRename,
  onDelete,
}: ConversationItemProps) {
  const title = conversation.title || UNTITLED

  if (editing) {
    return (
      <div className="sidebar-item sidebar-item-editing">
        <RenameInput
          initial={conversation.title}
          onCancel={onEndEdit}
          onSave={async (title) => {
            // 标题没有变化时直接结束编辑
            if (title !== conversation.title) await onRename(conversation.id, title)
            onEndEdit()
          }}
        />
      </div>
    )
  }

  return (
    <div className={`sidebar-item${active ? ' sidebar-item-active' : ''}`}>
      <button type="button" className="sidebar-select" disabled={busy} onClick={onSelect} title={title}>
        {title}
      </button>
      <div className="sidebar-item-actions">
        <button
          type="button"
          className="sidebar-icon"
          aria-label={`重命名会话：${title}`}
          title="重命名"
          disabled={busy}
          onClick={onStartEdit}
        >
          ✎
        </button>
        <button
          type="button"
          className="sidebar-icon sidebar-icon-danger"
          aria-label={`删除会话：${title}`}
          title="删除"
          disabled={busy}
          onClick={onDelete}
        >
          🗑
        </button>
      </div>
    </div>
  )
}

interface RenameInputProps {
  initial: string
  onSave: (title: string) => Promise<void>
  onCancel: () => void
}

/** 就地重命名：回车或失焦保存，Esc 取消。 */
function RenameInput({ initial, onSave, onCancel }: RenameInputProps) {
  const [value, setValue] = useState(initial)
  const inputRef = useRef<HTMLInputElement>(null)
  // 已经提交或取消后不再处理后续事件（例如按 Esc 后输入框失焦）
  const doneRef = useRef(false)

  // 挂载后聚焦并全选
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  async function commit() {
    if (doneRef.current) return
    const title = value.trim()
    // 标题为空或未修改时视为取消
    if (!title || title === initial) {
      doneRef.current = true
      onCancel()
      return
    }
    doneRef.current = true
    await onSave(title)
  }

  function cancel() {
    if (doneRef.current) return
    doneRef.current = true
    onCancel()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      void commit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
    }
  }

  return (
    <input
      ref={inputRef}
      className="sidebar-rename"
      value={value}
      maxLength={100}
      aria-label="会话标题"
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={handleKeyDown}
    />
  )
}
