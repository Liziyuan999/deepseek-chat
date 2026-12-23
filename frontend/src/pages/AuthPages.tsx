import { Link, useLocation, useNavigate } from 'react-router'
import { AuthForm } from '../components/AuthForm'
import { useAuth } from '../auth'

/** 登录后要回到的页面：优先使用守卫记下的来源页。 */
function useRedirectAfterLogin(): string {
  const location = useLocation()
  const from = (location.state as { from?: unknown } | null)?.from
  // 只接受站内路径，避免跳转到外部地址
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/'
}

export function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const redirectTo = useRedirectAfterLogin()

  return (
    <AuthForm
      title="登录"
      subtitle="登录后开始与 DeepSeek 对话"
      submitLabel="登录"
      pendingLabel="登录中…"
      onSubmit={async (username, password) => {
        await login(username, password)
        navigate(redirectTo, { replace: true })
      }}
      footer={
        <>
          还没有账号？<Link to="/register">注册</Link>
        </>
      }
    />
  )
}

export function RegisterPage() {
  const { register } = useAuth()
  const navigate = useNavigate()

  return (
    <AuthForm
      title="注册"
      subtitle="创建账号后即可使用全部功能"
      submitLabel="注册"
      pendingLabel="注册中…"
      showConfirm
      onSubmit={async (username, password) => {
        await register(username, password)
        navigate('/', { replace: true })
      }}
      footer={
        <>
          已有账号？<Link to="/login">登录</Link>
        </>
      }
    />
  )
}
