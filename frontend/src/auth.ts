import { createContext, useContext } from 'react'
import type { User } from './types'

export interface AuthState {
  /** 是否已完成启动时的登录状态检查。检查完成前不应渲染页面。 */
  ready: boolean
  user: User | null
  login: (username: string, password: string) => Promise<void>
  register: (username: string, password: string) => Promise<void>
  logout: () => void
}

/** 登录状态。由 AuthProvider 提供，通过 useAuth 读取。 */
export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return context
}
