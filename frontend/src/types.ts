/** 与后端约定的数据类型，字段与 docs/SPEC.md 一致。 */

export type ModelId = 'deepseek-flash' | 'deepseek-v4-pro'

export interface User {
  id: number
  username: string
  created_at: string
}

export interface TokenResponse {
  access_token: string
  token_type: string
  user: User
}

export interface Conversation {
  id: number
  title: string
  created_at: string
  updated_at: string
}

export interface Source {
  url: string
  title: string | null
  snippet?: string | null
  site_name?: string | null
}

/** 联网搜索的一次动作：搜索、打开网页、页内查找或阅读链接。 */
export type ToolAction =
  | { type: 'search'; queries: string[] }
  | { type: 'open_page' | 'find_in_page'; url: string; pattern?: string }
  | { type: 'read_link'; url: string }

/** 联网搜索的一次动作，随 tool 事件推送。 */
export interface ToolEvent {
  step: number
  status: 'started' | 'completed'
  action: ToolAction
  sources?: Source[]
  page?: { url: string; title: string | null; published_at?: string | null } | null
  error?: { code?: string } | null
}

/** 回答中的一处引用。位置按 Unicode 码点计数，与 content 对应。 */
export interface Annotation {
  url: string
  title: string
  start_index: number
  end_index: number
}

export interface Message {
  id: number | null
  role: 'user' | 'assistant'
  content: string
  reasoning_content?: string | null
  model?: string | null
  tool_calls?: unknown[] | null
  annotations?: Annotation[] | null
  finish_reason?: string | null
  created_at?: string
}

export interface ChatRequest {
  conversation_id: number | null
  content: string
  model: ModelId
  deep_thinking: boolean
  web_search: boolean
}

export type ChatEvent =
  | { type: 'meta'; conversation_id: number; user_message: Message; model: ModelId; deep_thinking: boolean; web_search: boolean }
  | { type: 'tool'; tool: ToolEvent }
  | { type: 'reasoning_delta'; delta: string }
  | { type: 'content_delta'; delta: string }
  | { type: 'done'; message: Message; title: string }
  | { type: 'error'; code: string; message: string }
