import type { ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { authApi, clearToken, getToken, setToken } from '../api/client'
import { AuthContext } from '../auth'
import type { User } from '../types'

/**
 * 提供登录状态。
 * 启动时用本地保存的令牌换取用户信息；令牌无效则清除，视为未登录。
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ ready: boolean; user: User | null }>({
    ready: getToken() === null,
    user: null,
  })

  useEffect(() => {
    const token = getToken()
    // 没有令牌时初始状态已是“未登录”，无需请求
    if (token === null) return

    let cancelled = false
    authApi
      .me()
      .then((user) => {
        if (!cancelled) setState({ ready: true, user })
      })
      .catch(() => {
        // 令牌已失效
        if (!cancelled) {
          clearToken()
          setState({ ready: true, user: null })
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const login = useCallback(async (username: string, password: string) => {
    const result = await authApi.login(username, password)
    setToken(result.access_token)
    setState({ ready: true, user: result.user })
  }, [])

  const register = useCallback(
    async (username: string, password: string) => {
      await authApi.register(username, password)
      // 注册成功后自动登录
      await login(username, password)
    },
    [login],
  )

  const logout = useCallback(() => {
    clearToken()
    setState({ ready: true, user: null })
  }, [])

  const value = useMemo(
    () => ({ ...state, login, register, logout }),
    [state, login, register, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
