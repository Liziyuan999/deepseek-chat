import type { Conversation, Message, TokenResponse, User } from '../types'

const TOKEN_KEY = 'deepseek_chat_token'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
}

/** 从后端的错误响应中取出适合展示给用户的文字。 */
export function errorMessage(status: number, detail: unknown): string {
  if (typeof detail === 'string' && detail) return detail
  if (Array.isArray(detail) && detail.length > 0) {
    // Pydantic 的校验错误：[{loc: [...], msg: "...", type: "..."}]
    const first = detail[0] as { msg?: string } | undefined
    if (first?.msg) return first.msg.replace(/^Value error,\s*/, '')
  }
  if (status === 401) return '登录已失效，请重新登录'
  if (status === 409) return '用户名已被占用'
  if (status === 422) return '输入内容不合法'
  if (status >= 500) return '服务器出错，请稍后重试'
  return '请求失败，请稍后重试'
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json')
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let response: Response
  try {
    response = await fetch(`/api${path}`, { ...init, headers })
  } catch {
    throw new ApiError(0, '无法连接服务器，请检查网络后重试')
  }

  if (response.status === 204) return undefined as T

  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    body = null
  }

  if (!response.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail
    throw new ApiError(response.status, errorMessage(response.status, detail))
  }
  return body as T
}

export const authApi = {
  register(username: string, password: string): Promise<User> {
    return request<User>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    })
  },
  login(username: string, password: string): Promise<TokenResponse> {
    return request<TokenResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    })
  },
  me(): Promise<User> {
    return request<User>('/auth/me')
  },
}

export const conversationsApi = {
  list(): Promise<Conversation[]> {
    return request<Conversation[]>('/conversations')
  },
  create(title = ''): Promise<Conversation> {
    return request<Conversation>('/conversations', {
      method: 'POST',
      body: JSON.stringify({ title }),
    })
  },
  rename(id: number, title: string): Promise<Conversation> {
    return request<Conversation>(`/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    })
  },
  remove(id: number): Promise<void> {
    return request<void>(`/conversations/${id}`, { method: 'DELETE' })
  },
  messages(id: number): Promise<Message[]> {
    return request<Message[]>(`/conversations/${id}/messages`)
  },
}
