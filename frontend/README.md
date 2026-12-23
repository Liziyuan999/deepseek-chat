# 前端

DeepSeek 聊天页面的前端，基于 React 19、TypeScript 和 Vite。

## 本地开发

```bash
npm install
npm run dev
```

开发服务器默认运行在 `http://localhost:5173`，`/api` 开头的请求会转发到 `http://127.0.0.1:8000` 的后端。后端地址不同时，可通过环境变量指定：

```bash
VITE_BACKEND_URL=http://127.0.0.1:9000 npm run dev
```

## 构建

```bash
npm run build
```

构建产物输出到 `dist/`，由 Nginx 托管。

## 目录结构

```
src/
├── main.tsx      入口
├── App.tsx       路由
├── api/          后端接口调用
├── components/   页面组件
└── types.ts      与后端约定数据类型
```
