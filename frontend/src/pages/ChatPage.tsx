import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, conversationsApi } from '../api/client'
import { streamChat } from '../api/stream'
import { ConfirmDialog, Toast } from '../components/ConfirmDialog'
import { Markdown } from '../components/Markdown'
import { Sidebar } from '../components/Sidebar'
import { ThinkingBlock } from '../components/ThinkingBlock'
import { ToolSteps } from '../components/ToolSteps'
import { mergeToolEvent, toolsFromHistory } from '../toolSteps'
import { useAuth } from '../auth'
import { DEFAULT_MODEL, MODEL_OPTIONS, modelLabel } from '../models'
import type { Conversation, Message, ModelId, ToolEvent } from '../types'
import './ChatPage.css'

const UNTITLED = '新会话'
const MAX_INPUT = 8000

/** 界面使用的消息：在接口消息基础上附带本次回答的联网搜索步骤。 */
type UiMessage = Message & { tools?: ToolEvent[] }

/**
 * 聊天页：左侧是会话列表，右侧是当前会话的消息与输入框。
 * 消息通过 SSE 流式接收，边收边渲染。
 */
export function ChatPage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [input, setInput] = useState('')
  const [deepThinking, setDeepThinking] = useState(true)
  const [webSearch, setWebSearch] = useState(false)
  const [model, setModel] = useState<ModelId>(DEFAULT_MODEL)
  const [pendingDelete, setPendingDelete] = useState<Conversation | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  const abortRef = useRef<AbortController | null>(null)
  const sendingRef = useRef(false)
  // 每次切换会话时递增，用来丢弃过期的历史消息请求
  const loadSeqRef = useRef(0)
  const messagesRef = useRef<HTMLElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  // 用户是否停留在消息区底部；向上滚动后暂停自动滚动，回到底部后恢复
  const atBottomRef = useRef(true)

  const dismissError = useCallback(() => setError(''), [])
  const reportError = useCallback((err: unknown, fallback: string) => {
    setError(err instanceof ApiError ? err.message : fallback)
  }, [])

  const fetchConversations = useCallback(() => conversationsApi.list(), [])
  const refreshConversations = useCallback(async () => {
    try {
      setConversations(await fetchConversations())
    } catch (err) {
      reportError(err, '加载会话列表失败')
    }
  }, [fetchConversations, reportError])

  // 进入页面时加载会话列表
  useEffect(() => {
    let cancelled = false
    fetchConversations()
      .then((list) => {
        if (!cancelled) setConversations(list)
      })
      .catch((err: unknown) => {
        if (!cancelled) reportError(err, '加载会话列表失败')
      })
    return () => {
      cancelled = true
    }
  }, [fetchConversations, reportError])

  // 离开页面时中断正在进行的请求
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  // 有新内容时自动滚到底部（仅当用户本来就在底部）
  useEffect(() => {
    const el = messagesRef.current
    if (el && atBottomRef.current) el.scrollTop = el.scrollHeight
  }, [messages, streaming])

  // 输入框随内容自动增高
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [input])

  function handleMessagesScroll() {
    const el = messagesRef.current
    if (!el) return
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }

  function openConversation(conversation: Conversation) {
    if (sendingRef.current) return
    const seq = ++loadSeqRef.current
    setActiveId(conversation.id)
    setMessages([])
    setInput('')
    setLoadingMessages(true)
    atBottomRef.current = true
    conversationsApi
      .messages(conversation.id)
      .then((list) => {
        if (loadSeqRef.current === seq) {
          setMessages(list.map((item) => ({ ...item, tools: toolsFromHistory(item.tool_calls) })))
        }
      })
      .catch((err: unknown) => {
        if (loadSeqRef.current === seq) reportError(err, '加载历史消息失败')
      })
      .finally(() => {
        if (loadSeqRef.current === seq) setLoadingMessages(false)
      })
  }

  function startNewConversation() {
    if (sendingRef.current) return
    loadSeqRef.current++
    setActiveId(null)
    setMessages([])
    setLoadingMessages(false)
    setInput('')
    atBottomRef.current = true
    textareaRef.current?.focus()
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
    if (!target || sendingRef.current) return
    setDeleting(true)
    try {
      await conversationsApi.remove(target.id)
      setConversations((list) => list.filter((item) => item.id !== target.id))
      // 删除的是当前打开的会话时，右侧回到新会话状态
      if (activeId === target.id) {
        loadSeqRef.current++
        setActiveId(null)
        setMessages([])
        setLoadingMessages(false)
        setInput('')
        textareaRef.current?.focus()
      }
      setPendingDelete(null)
    } catch (err) {
      reportError(err, '删除失败')
      setPendingDelete(null)
    } finally {
      setDeleting(false)
    }
  }

  function patchLastAssistant(updater: (message: UiMessage) => UiMessage) {
    setMessages((prev) => {
      const next = [...prev]
      for (let index = next.length - 1; index >= 0; index--) {
        const item = next[index]
        if (item && item.role === 'assistant') {
          next[index] = updater(item)
          break
        }
      }
      return next
    })
  }

  /** 移除还没有收到内容的助手占位气泡。 */
  function removeEmptyAssistant() {
    setMessages((prev) => {
      const last = prev[prev.length - 1]
      if (last && last.role === 'assistant' && last.id === null && !last.content && !last.reasoning_content) {
        return prev.slice(0, -1)
      }
      return prev
    })
  }

  /** 移除尚未得到服务端确认的乐观消息。 */
  function removeOptimistic() {
    setMessages((prev) => prev.filter((item) => item.id !== null))
  }

  async function handleSend() {
    const content = input.trim()
    if (!content || sendingRef.current) return

    const controller = new AbortController()
    abortRef.current = controller
    sendingRef.current = true
    setStreaming(true)
    setInput('')
    setError('')
    loadSeqRef.current++
    setLoadingMessages(false)
    atBottomRef.current = true

    const wasNewConversation = activeId === null
    let conversationId = activeId
    const optimisticUser: Message = { id: null, role: 'user', content }
    const placeholder: UiMessage = {
      id: null,
      role: 'assistant',
      content: '',
      reasoning_content: '',
      model,
      tools: [],
    }
    setMessages((prev) => [...prev, optimisticUser, placeholder])
    textareaRef.current?.focus()

    let gotMeta = false
    let terminal = false

    try {
      for await (const event of streamChat(
        {
          conversation_id: activeId,
          content,
          model,
          deep_thinking: deepThinking,
          web_search: webSearch,
        },
        controller.signal,
      )) {
        switch (event.type) {
          case 'meta': {
            gotMeta = true
            conversationId = event.conversation_id
            if (wasNewConversation) {
              setActiveId(event.conversation_id)
              const now = event.user_message.created_at ?? new Date().toISOString()
              setConversations((prev) => [
                { id: event.conversation_id, title: '', created_at: now, updated_at: now },
                ...prev.filter((item) => item.id !== event.conversation_id),
              ])
            }
            setMessages((prev) =>
              prev.map((item) =>
                item.role === 'user' && item.id === null ? event.user_message : item,
              ),
            )
            break
          }
          case 'reasoning_delta': {
            patchLastAssistant((message) => ({
              ...message,
              reasoning_content: (message.reasoning_content ?? '') + event.delta,
            }))
            break
          }
          case 'content_delta': {
            patchLastAssistant((message) => ({ ...message, content: message.content + event.delta }))
            break
          }
          case 'tool': {
            patchLastAssistant((message) => ({
              ...message,
              tools: mergeToolEvent(message.tools ?? [], event.tool),
            }))
            break
          }
          case 'done': {
            terminal = true
            setMessages((prev) => {
              const next = [...prev]
              for (let index = next.length - 1; index >= 0; index--) {
                const item = next[index]
                if (item && item.role === 'assistant' && item.id === null) {
                  // 保留本次回答的搜索步骤与来源卡片
                  next[index] = { ...event.message, tools: item.tools }
                  break
                }
              }
              return next
            })
            if (conversationId !== null) {
              const targetId = conversationId
              setConversations((prev) =>
                prev.map((item) => (item.id === targetId ? { ...item, title: event.title || item.title } : item)),
              )
            }
            break
          }
          case 'error': {
            terminal = true
            setError(event.message)
            removeEmptyAssistant()
            break
          }
        }
      }

      if (!terminal && !controller.signal.aborted) {
        setError('连接意外中断，请重试')
        removeEmptyAssistant()
      }
    } catch (err) {
      if (controller.signal.aborted) {
        // 用户点击了「停止」：保留已经生成的内容
        if (!gotMeta) removeOptimistic()
      } else {
        reportError(err, '发送消息失败，请稍后重试')
        if (!gotMeta) removeOptimistic()
        else removeEmptyAssistant()
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      sendingRef.current = false
      setStreaming(false)
      if (gotMeta) void refreshConversations()
    }
  }

  function handleStop() {
    abortRef.current?.abort()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void handleSend()
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void handleSend()
  }

  function handleLogout() {
    abortRef.current?.abort()
    logout()
    navigate('/login', { replace: true })
  }

  const activeConversation = conversations.find((item) => item.id === activeId) ?? null
  const showWelcome = activeId === null && messages.length === 0 && !loadingMessages
  const lastIndex = messages.length - 1
  const canSend = input.trim().length > 0 && !streaming

  return (
    <div className="chat-shell">
      <Sidebar
        conversations={conversations}
        activeId={activeId}
        username={user?.username ?? ''}
        busy={streaming}
        onSelect={openConversation}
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

        {showWelcome ? (
          <section className="chat-welcome">
            <h1>开始新对话</h1>
            <p>输入你的问题，和 DeepSeek 开始聊天。</p>
          </section>
        ) : (
          <section
            className="chat-messages"
            aria-label="对话消息"
            ref={messagesRef}
            onScroll={handleMessagesScroll}
          >
            {loadingMessages && <p className="chat-hint">加载消息中…</p>}
            {!loadingMessages && messages.length === 0 && (
              <p className="chat-hint">这个会话还没有消息</p>
            )}
            {!loadingMessages &&
              messages.map((message, index) => {
                const liveAssistant = streaming && index === lastIndex && message.role === 'assistant'
                if (message.role === 'user') {
                  return (
                    <article key={message.id ?? `pending-${index}`} className="chat-row chat-row-user">
                      <div className="chat-bubble chat-bubble-user">
                        <span className="sr-only">你：</span>
                        <p className="chat-text">{message.content}</p>
                      </div>
                    </article>
                  )
                }
                const reasoning = message.reasoning_content ?? ''
                const hasReasoning = reasoning.length > 0
                const hasContent = message.content.length > 0
                const tools = message.tools ?? toolsFromHistory(message.tool_calls)
                // 正文开始输出后，思考区块重新挂载为默认折叠
                return (
                  <article key={message.id ?? `pending-${index}`} className="chat-row chat-row-assistant">
                    <div className="chat-assistant-col">
                      <ToolSteps tools={tools} live={liveAssistant} />
                      {hasReasoning && (
                        <ThinkingBlock
                          key={hasContent ? 'settled' : 'live'}
                          reasoning={reasoning}
                          live={liveAssistant && !hasContent}
                          defaultOpen={liveAssistant && !hasContent}
                        />
                      )}
                      {(hasContent || (!hasReasoning && !tools.length && liveAssistant)) && (
                        <div className="chat-bubble chat-bubble-assistant md-bubble">
                          <span className="sr-only">DeepSeek：</span>
                          {hasContent ? (
                            <Markdown content={message.content} annotations={message.annotations} />
                          ) : (
                            <p className="chat-thinking">正在思考…</p>
                          )}
                        </div>
                      )}
                      {message.model && (
                        <p className="chat-model-tag">由 {modelLabel(message.model)} 生成</p>
                      )}
                    </div>
                  </article>
                )
              })}
          </section>
        )}

        <div className="chat-composer-wrap">
          <div className="chat-toolbar">
            <button
              type="button"
              className={`chat-toggle${deepThinking ? ' chat-toggle-active' : ''}`}
              aria-pressed={deepThinking}
              disabled={streaming}
              title="开启后模型会先思考再回答"
              onClick={() => setDeepThinking((value) => !value)}
            >
              <span aria-hidden="true">✦</span>
              深度思考
            </button>
            <button
              type="button"
              className={`chat-toggle${webSearch ? ' chat-toggle-active' : ''}`}
              aria-pressed={webSearch}
              disabled={streaming}
              title="开启后模型会先联网搜索再回答，并标注来源"
              onClick={() => setWebSearch((value) => !value)}
            >
              <span aria-hidden="true">🌐</span>
              联网搜索
            </button>
            <span className="chat-toolbar-spacer" />
            <label className="chat-model" htmlFor="chat-model-select">
              <span className="sr-only">选择模型</span>
              <select
                id="chat-model-select"
                className="chat-model-select"
                aria-label="选择模型"
                value={model}
                disabled={streaming}
                onChange={(event) => setModel(event.target.value as ModelId)}
              >
                {MODEL_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id} title={option.description}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <form className="chat-composer" onSubmit={handleSubmit}>
            <textarea
              ref={textareaRef}
              className="chat-input"
              value={input}
              rows={1}
              maxLength={MAX_INPUT}
              placeholder="给 DeepSeek 发送消息"
              aria-label="消息输入框"
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleKeyDown}
            />
            {streaming ? (
              <button type="button" className="chat-send chat-stop" onClick={handleStop}>
                停止
              </button>
            ) : (
              <button type="submit" className="chat-send" disabled={!canSend}>
                发送
              </button>
            )}
          </form>
          <p className="chat-composer-hint">Enter 发送，Shift + Enter 换行</p>
        </div>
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
