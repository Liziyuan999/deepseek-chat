import { Navigate, Route, Routes } from 'react-router'

/** 应用路由。登录、聊天等页面在后续功能分支中逐步加入。 */
export default function App() {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <main style={{ padding: '48px 24px', maxWidth: 720, margin: '0 auto' }}>
            <h1>DeepSeek 聊天</h1>
            <p>前端工程已初始化，页面功能开发中。</p>
          </main>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
