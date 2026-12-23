import { useState, type FormEvent, type ReactNode } from 'react'
import { ApiError } from '../api/client'
import './AuthForm.css'

interface AuthFormProps {
  title: string
  subtitle: string
  submitLabel: string
  pendingLabel: string
  showConfirm?: boolean
  onSubmit: (username: string, password: string) => Promise<void>
  footer: ReactNode
}

const USERNAME_HINT = '3–32 个字符'
const PASSWORD_HINT = '6–72 个字符'

export function AuthForm({
  title,
  subtitle,
  submitLabel,
  pendingLabel,
  showConfirm = false,
  onSubmit,
  footer,
}: AuthFormProps) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  const valid =
    username.trim().length >= 3 &&
    username.trim().length <= 32 &&
    password.length >= 6 &&
    password.length <= 72 &&
    (!showConfirm || confirm === password)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !valid) return
    setError('')
    setPending(true)
    try {
      await onSubmit(username.trim(), password)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '操作失败，请稍后重试')
      setPending(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="auth-logo" aria-hidden="true">
            <svg viewBox="0 0 64 64" width="40" height="40">
              <rect width="64" height="64" rx="14" fill="currentColor" />
              <path
                d="M17 18h30a5 5 0 0 1 5 5v16a5 5 0 0 1-5 5H30l-9 8v-8h-4a5 5 0 0 1-5-5V23a5 5 0 0 1 5-5z"
                fill="#fff"
              />
            </svg>
          </span>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <label className="auth-field">
            <span>用户名</span>
            <input
              type="text"
              name="username"
              autoComplete="username"
              placeholder={USERNAME_HINT}
              value={username}
              maxLength={32}
              onChange={(event) => setUsername(event.target.value)}
              autoFocus
              disabled={pending}
            />
          </label>

          <label className="auth-field">
            <span>密码</span>
            <input
              type="password"
              name="new-password"
              autoComplete={showConfirm ? 'new-password' : 'current-password'}
              placeholder={PASSWORD_HINT}
              value={password}
              maxLength={72}
              onChange={(event) => setPassword(event.target.value)}
              disabled={pending}
            />
          </label>

          {showConfirm && (
            <label className="auth-field">
              <span>确认密码</span>
              <input
                type="password"
                name="confirm-password"
                autoComplete="new-password"
                placeholder="再输入一次密码"
                value={confirm}
                maxLength={72}
                onChange={(event) => setConfirm(event.target.value)}
                disabled={pending}
              />
            </label>
          )}

          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="auth-submit" disabled={!valid || pending}>
            {pending ? pendingLabel : submitLabel}
          </button>
        </form>

        <div className="auth-footer">{footer}</div>
      </div>
    </div>
  )
}
