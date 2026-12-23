import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { useAuth } from '../auth'

/**
 * 登录守卫：包裹需要登录的页面。
 * 未登录时跳转到登录页，并把当前位置记下来，登录后回到这里。
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { ready, user } = useAuth()
  const location = useLocation()

  if (!ready) return null
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  return children
}

/** 游客守卫：包裹登录、注册页。已登录的用户直接进入聊天页。 */
export function GuestOnly({ children }: { children: ReactNode }) {
  const { ready, user } = useAuth()
  if (!ready) return null
  if (user) return <Navigate to="/" replace />
  return children
}
