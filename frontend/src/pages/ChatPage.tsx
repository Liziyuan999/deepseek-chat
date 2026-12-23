import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, conversationsApi } from '../api/client'
import { ConfirmDialog, Toast } from '../components/ConfirmDialog'
import { Sidebar } from '../components/Sidebar'
import { useAuth } from '../auth'
import type { Conversation, Message } from '../types'
import './ChatPage.css'

const UNTITLED = '新会话'

/**
 * 聊天页：左侧是会话列表，右侧是当前会话。
 * 本页面负责会话的加载与管理，并展示所选会话的历史消息；消息的收发在后续分支中加入。
 */
export function ChatPage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Conversation | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  const dismissError = useCallback(() => setError(''), [])

  const reportError = useCallback((err: unknown, fallback: string) => {
    setError(err instanceof ApiError ? err.message : fallback)
  }, [])

  // 进入页面时加载会话列表
  useEffect(() => {
    let cancelled = false
    conversationsApi
      .list()
      .then((list) => {
        if (!cancelled) setConversations(list)
      })
      .catch((err: unknown) => {
        if (!cancelled) reportError(err, '加载会话列表失败')
      })
    return () => {
      cancelled = true
    }
  }, [reportError])

  function startNewConversation() {
    setActiveId(null)
  }

  async function handleRename(id: number, title: string) {
    try {
      const updated = await conversationsApi.rename(id, title)
      setConversations((list) => list.map((item) => (item.id === id ? updated : item)))
    } catch (err) {
      reportError(err, '重命名失败')
    }
  }

  async function handleDelete() {
    const target = pendingDelete
    if (!target) return
    setDeleting(true)
    try {
      await conversationsApi.remove(target.id)
      setConversations((list) => list.filter((item) => item.id !== target.id))
      // 删除的是当前打开的会话时，右侧回到新会话状态
      if (activeId === target.id) setActiveId(null)
      setPendingDelete(null)
    } catch (err) {
      reportError(err, '删除失败')
      setPendingDelete(null)
    } finally {
      setDeleting(false)
    }
  }

  function handleLogout() {
    logout()
    navigate('/login', { replace: true })
  }

  const activeConversation = conversations.find((item) => item.id === activeId) ?? null

  return (
    <div className="chat-shell">
      <Sidebar
        conversations={conversations}
        activeId={activeId}
        username={user?.username ?? ''}
        onSelect={(conversation) => setActiveId(conversation.id)}
        onNew={startNewConversation}
        onRename={handleRename}
        onDelete={(conversation) => setPendingDelete(conversation)}
      />

      <main className="chat-main">
        <header className="chat-topbar">
          <h1 className="chat-title">{activeConversation ? activeConversation.title || UNTITLED : ''}</h1>
          <button type="button" className="chat-logout" onClick={handleLogout}>
            退出登录
          </button>
        </header>

        {activeId === null ? (
          <section className="chat-welcome">
            <h1>开始新对话</h1>
            <p>消息与对话功能开发中。</p>
          </section>
        ) : (
          // 用 key 让每个会话拥有独立的加载状态，切换会话时自动重新挂载
          <ConversationMessages key={activeId} conversationId={activeId} onError={reportError} />
        )}
      </main>

      {pendingDelete && (
        <ConfirmDialog
          title="删除会话"
          description={`确定删除「${pendingDelete.title || UNTITLED}」吗？会话中的消息会一并删除，且无法恢复。`}
          pending={deleting}
          onConfirm={() => void handleDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {error && <Toast onClose={dismissError}>{error}</Toast>}
    </div>
  )
}

interface ConversationMessagesProps {
  conversationId: number
  onError: (err: unknown, fallback: string) => void
}

/** 加载并展示一个会话的历史消息。 */
function ConversationMessages({ conversationId, onError }: ConversationMessagesProps) {
  const [state, setState] = useState<{ loading: boolean; messages: Message[] }>({
    loading: true,
    messages: [],
  })

  useEffect(() => {
    let cancelled = false
    conversationsApi
      .messages(conversationId)
      .then((messages) => {
        if (!cancelled) setState({ loading: false, messages })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setState({ loading: false, messages: [] })
        onError(err, '加载历史消息失败')
      })
    return () => {
      cancelled = true
    }
  }, [conversationId, onError])

  return (
    <section className="chat-messages" aria-label="历史消息">
      {state.loading && <p className="chat-hint">加载消息中…</p>}
      {!state.loading && state.messages.length === 0 && <p className="chat-hint">这个会话还没有消息</p>}
      {!state.loading &&
        state.messages.map((message, index) => (
          <article
            key={message.id ?? `${message.role}-${index}`}
            className={`chat-row chat-row-${message.role}`}
          >
            <div className={`chat-bubble chat-bubble-${message.role}`}>
              <span className="sr-only">{message.role === 'user' ? '你' : 'DeepSeek'}：</span>
              <p className="chat-text">{message.content}</p>
            </div>
          </article>
        ))}
    </section>
  )
}
