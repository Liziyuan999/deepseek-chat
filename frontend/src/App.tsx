import { Navigate, Route, Routes } from 'react-router'
import { GuestOnly, RequireAuth } from './components/RequireAuth'
import { LoginPage, RegisterPage } from './pages/AuthPages'

/** 应用路由。聊天页面在后续功能分支中加入。 */
export default function App() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <GuestOnly>
            <LoginPage />
          </GuestOnly>
        }
      />
      <Route
        path="/register"
        element={
          <GuestOnly>
            <RegisterPage />
          </GuestOnly>
        }
      />
      <Route
        path="/"
        element={
          <RequireAuth>
            <main style={{ padding: '48px 24px', maxWidth: 720, margin: '0 auto' }}>
              <h1>DeepSeek 聊天</h1>
              <p>聊天功能开发中。</p>
            </main>
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
