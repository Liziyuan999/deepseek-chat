# DeepSeek 聊天页面 — 规格设计文件

> 版本：1.0  
> 日期：2026-12-23  
> 关联文档：[计划文档](./PLAN.md)、[分支规范](./GITFLOW.md)

## 1. 项目概述

使用 vibe coding 的方式开发一套 DeepSeek 聊天页面，包含登录注册、SSE 流式对话、会话管理、深度思考、联网搜索、Markdown 流式渲染与模型切换。

### 1.1 技术栈

| 层次 | 选型 | 说明 |
| --- | --- | --- |
| 前端 | React 19 + TypeScript + Vite | SPA，构建产物由 Nginx 容器托管 |
| 后端 | FastAPI (Python 3.12) | 提供 REST API 与 SSE 接口 |
| 数据库 | MySQL 8.0 | 存储用户、会话、消息 |
| 模型服务 | DeepSeek OpenAI 兼容接口 | `https://api.deepseek.com/chat/completions` |
| 部署 | Docker + Docker Compose | `frontend` / `backend` / `mysql` 三个容器 |

### 1.2 系统架构

```
┌──────────┐   HTTP / SSE    ┌──────────┐   HTTPS   ┌──────────────┐
│  React   │ ──────────────▶ │ FastAPI  │ ────────▶ │   DeepSeek   │
│  (Nginx) │ ◀────────────── │ (uvicorn)│ ◀──────── │  API Server  │
└──────────┘                 └────┬─────┘           └──────────────┘
                                  │ SQLAlchemy + PyMySQL
                             ┌────▼─────┐
                             │  MySQL   │
                             └──────────┘
```

- 前端所有请求都以 `/api` 为前缀，由 Nginx 反向代理到后端。
- 聊天接口使用 Server-Sent Events（SSE）：后端一边接收 DeepSeek 的流式分片，一边解析并转发给前端，前端边收边渲染。

## 2. 数据模型

### 2.1 ER 关系

```
User 1 ──── * Conversation 1 ──── * Message
```

### 2.2 表结构

#### users

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| id | BIGINT | PK, AUTO_INCREMENT | |
| username | VARCHAR(32) | UNIQUE, NOT NULL | 登录用户名，3–32 字符 |
| password_hash | VARCHAR(255) | NOT NULL | bcrypt 哈希 |
| created_at | DATETIME | NOT NULL | |

#### conversations

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| id | BIGINT | PK, AUTO_INCREMENT | |
| user_id | BIGINT | FK → users.id, NOT NULL | 所属用户 |
| title | VARCHAR(100) | NOT NULL, DEFAULT '' | 会话标题 |
| created_at | DATETIME | NOT NULL | |
| updated_at | DATETIME | NOT NULL | 最后活跃时间，会话列表按此倒序 |

索引：`idx_user_updated (user_id, updated_at)`。

#### messages

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| id | BIGINT | PK, AUTO_INCREMENT | |
| conversation_id | BIGINT | FK → conversations.id, NOT NULL | 所属会话 |
| role | VARCHAR(16) | NOT NULL | `user` / `assistant` |
| content | MEDIUMTEXT | NOT NULL | 消息正文（Markdown） |
| reasoning_content | MEDIUMTEXT | NULL | 深度思考内容 |
| model | VARCHAR(32) | NULL | 生成该消息使用的模型 |
| tool_calls | JSON | NULL | 联网搜索的服务端工具调用记录（`server_tool_calls`，原样保存，下一轮原样传回） |
| annotations | JSON | NULL | 回答中的引用位置，`[{url, title, start_index, end_index}]` |
| finish_reason | VARCHAR(16) | NULL | `stop` 正常结束；`stopped` 用户手动停止；`length` 达到最大长度 |
| created_at | DATETIME | NOT NULL | |

索引：`idx_conversation_created (conversation_id, created_at, id)`。

级联删除：删除用户时级联删除其会话；删除会话时级联删除其消息。

## 3. API 设计

所有接口以 `/api` 为前缀。除注册、登录、健康检查外，均需要在请求头携带 `Authorization: Bearer <access_token>`。

### 3.1 认证

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/register` | 注册 |
| POST | `/api/auth/login` | 登录 |
| GET | `/api/auth/me` | 获取当前用户 |

**POST /api/auth/register**

请求体：

```json
{ "username": "alice", "password": "123456" }
```

响应 `201`：

```json
{ "id": 1, "username": "alice", "created_at": "2026-12-23T10:00:00" }
```

错误：用户名或密码格式不合法返回 `422`；用户名已存在返回 `409`。

**POST /api/auth/login**

请求体：

```json
{ "username": "alice", "password": "123456" }
```

响应 `200`：

```json
{
  "access_token": "<jwt>",
  "token_type": "bearer",
  "user": { "id": 1, "username": "alice", "created_at": "2026-12-23T10:00:00" }
}
```

错误：用户名或密码错误返回 `401`。

### 3.2 会话管理

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/conversations` | 会话列表 |
| POST | `/api/conversations` | 新建会话 |
| PATCH | `/api/conversations/{id}` | 重命名会话 |
| DELETE | `/api/conversations/{id}` | 删除会话 |
| GET | `/api/conversations/{id}/messages` | 历史消息 |

- 所有会话接口只操作当前登录用户自己的数据；访问不属于自己的会话返回 `404`（不泄露该会话是否存在）。
- 会话标题初始为空字符串，前端将空标题显示为「新会话」。
- 首轮对话成功结束后自动生成标题：优先使用模型生成的标题，生成失败时取首条用户消息的前 30 个字符。标题非空的会话（用户已手动重命名）不会被覆盖。

### 3.3 对话（SSE）

**POST /api/chat/stream**

请求体：

```json
{
  "conversation_id": 1,
  "content": "你好",
  "model": "deepseek-flash",
  "deep_thinking": true,
  "web_search": false
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| conversation_id | integer | 否 | 为空时自动创建新会话，ID 随 `meta` 事件返回 |
| content | string | 是 | 用户消息，1–8000 字符 |
| model | string | 否 | `deepseek-flash`（默认）或 `deepseek-v4-pro` |
| deep_thinking | boolean | 否 | 是否开启深度思考，默认 `true` |
| web_search | boolean | 否 | 是否开启联网搜索，默认 `false` |

响应：`Content-Type: text/event-stream`。每个事件由 `event:` 与 `data:` 两行组成，`data` 恒为 JSON 对象。

#### 3.3.1 事件顺序

```text
meta            固定第一个，会话与用户消息已入库
tool            零到多次，联网搜索的进度
reasoning_delta 零到多次，深度思考增量
content_delta   零到多次，正文增量
done | error    固定最后一个
```

`tool`、`reasoning_delta`、`content_delta` 可以交错出现（例如思考 → 搜索 → 再思考 → 正文）。

#### 3.3.2 事件载荷

`data` 恒为 JSON 对象，字段如下。

| event | data 字段 | 说明 |
| --- | --- | --- |
| `meta` | `conversation_id`、`user_message`、`model`、`deep_thinking`、`web_search` | 流开始。前端收到后显示用户气泡；`conversation_id` 是本轮流式请求所属的会话 |
| `tool` | `step`、`status`、`action`、`sources?`、`page?`、`error?` | 一次联网搜索动作。`status` 为 `started` 或 `completed`；`action.type` 为 `search`、`open_page`、`find_in_page`、`read_link` |
| `reasoning_delta` | `delta` | 思考内容增量 |
| `content_delta` | `delta` | 正文增量 |
| `done` | `message` | 完整的助手消息（已入库），字段见 `/messages` 接口；另含 `title`（本轮结束后会话的最新标题） |
| `error` | `code`、`message` | 出错。`message` 不包含 API Key 等敏感信息 |

示例：

```text
event: meta
data: {"conversation_id": 9, "user_message": {"id": 17, "role": "user", "content": "2026 年诺贝尔物理学奖得主是谁？"}, "model": "deepseek-flash", "deep_thinking": true, "web_search": true}

event: reasoning_delta
data: {"delta": "用户问的是最新信息，我需要搜索一下。"}

event: tool
data: {"step": 1, "status": "started", "action": {"type": "search", "queries": ["2026 诺贝尔物理学奖"]}}

event: tool
data: {"step": 1, "status": "completed", "action": {"type": "search", "queries": ["2026 诺贝尔物理学奖"]}, "sources": [{"title": "…", "url": "https://example.com/news", "snippet": "…", "site_name": "Example News"}]}

event: content_delta
data: {"delta": "根据最新消息，"}

event: done
data: {"message": {"id": 18, "role": "assistant", "content": "…", "reasoning_content": "…", "model": "deepseek-flash", "tool_calls": [], "annotations": [], "finish_reason": "stop"}, "title": "2026 年诺贝尔物理学奖得主"}
```

#### 3.3.3 停止生成

前端中断 SSE 连接（关闭 `fetch` 的 `ReadableStream` 或 `AbortController.abort()`）即视为停止生成。后端检测到客户端断开后立即断开与 DeepSeek 的连接，并把已经收到的部分内容作为助手消息入库，`finish_reason` 记为 `stopped`。

#### 3.3.4 出错处理

| 场景 | 行为 |
| --- | --- |
| 会话不属于当前用户 | 流尚未开始，返回 HTTP `404` |
| 未配置 API Key | `error` 事件，`code` 为 `upstream_error` |
| DeepSeek 返回 4xx/5xx | `error` 事件，`code` 为 `upstream_error`，`message` 为按状态码翻译的中文提示 |
| DeepSeek 流中途出错 | `error` 事件，`code` 为 `upstream_error` |
| 网络异常、超时 | `error` 事件，`code` 为 `upstream_error` |

出错时，如果已经收到部分内容，则把已有内容入库并标记 `finish_reason` 为 `stopped`，保证会话历史与用户看到的一致。

### 3.4 历史消息

**GET /api/conversations/{id}/messages**

响应 `200`，按发送顺序排列：

```json
[
  {
    "id": 17,
    "role": "user",
    "content": "你好",
    "reasoning_content": null,
    "model": null,
    "tool_calls": null,
    "annotations": null,
    "finish_reason": null,
    "created_at": "2026-12-23T10:00:00"
  },
  {
    "id": 18,
    "role": "assistant",
    "content": "你好！有什么可以帮你的吗？",
    "reasoning_content": "用户只是打了个招呼，简单回复即可。",
    "model": "deepseek-flash",
    "tool_calls": null,
    "annotations": null,
    "finish_reason": "stop",
    "created_at": "2026-12-23T10:00:03"
  }
]
```

### 3.5 通用约定

| 状态码 | 含义 |
| --- | --- |
| 200 / 201 | 成功 |
| 401 | 未登录、令牌无效或已过期 |
| 404 | 资源不存在，或不属于当前用户 |
| 409 | 用户名已被占用 |
| 422 | 请求参数不合法（Pydantic 校验失败，字段 `detail` 为错误列表） |
| 502 | 上游模型服务出错（仅非流式接口） |

除 SSE 接口外，响应统一为 JSON。SSE 接口在流开始前出错时直接返回对应的 HTTP 状态码和 JSON `detail`；流开始后出错则通过 `error` 事件返回。

## 4. 前端设计

### 4.1 页面与路由

| 路由 | 页面 | 说明 |
| --- | --- | --- |
| `/login` | 登录 | 未登录时的默认页，可跳转注册 |
| `/register` | 注册 | 注册成功后自动登录并进入聊天页 |
| `/` | 聊天页 | 需要登录，未登录跳转 `/login` |

聊天页布局：

```
┌────────────┬──────────────────────────────────────────────┐
│ 新会话     │                                              │
│            │               对话消息区                     │
│ 会话 1  ⋯  │        （用户气泡 / 助手气泡 / 思考过程）      │
│ 会话 2  ⋯  │                                              │
│            │  ┌────────────────────────────────────────┐  │
│ ─────────  │  │ 输入框                        发送 ⏎     │  │
│ 用户名     │  └────────────────────────────────────────┘  │
└────────────┴──────────────────────────────────────────────┘
```

### 4.2 功能点

**登录注册**

- 用户名 3–32 个字符，密码 6–72 个字符。
- 登录成功后把 JWT 存入 `localStorage`，刷新页面保持登录。
- 登录页、注册页显示后端返回的错误信息。

**会话管理**

- 左侧边栏按最后活跃时间倒序显示会话。
- 「新会话」清空右侧并聚焦输入框，发送第一条消息时才真正创建会话。
- 悬停会话显示操作按钮：重命名、删除。重命名就地编辑，回车或失焦保存，Esc 取消；删除需要二次确认。
- 删除当前打开的会话后，右侧回到新会话状态。

**流式对话**

- 发送后立即显示用户消息，随后显示助手消息。
- 生成期间输入框可用，发送按钮变成「停止」，点击后中断生成并保留已生成的内容。
- 同一会话同一时间只允许一个进行中的请求。
- 自动滚动到最新内容；用户手动向上滚动时暂停自动滚动，回到底部后恢复。

**Markdown 流式渲染**

- 使用 `react-markdown` + `remark-gfm` 渲染，支持表格、任务列表、删除线、自动链接。
- 代码块使用 `highlight.js` 高亮，并提供复制按钮。
- 流式输出时代码块尚未闭合时也能正常渲染，不出现闪烁的原始字符。

**深度思考**

- 开启后，助手气泡上方显示可折叠的「已深度思考」区块，思考过程逐字显示。
- 正文开始输出后，思考区块默认折叠为一行摘要，点击可展开。

**联网搜索**

- 开启后，思考区块上方显示搜索步骤：「正在搜索 …」→ 搜索完成后展示来源卡片（标题、站点名，点击新窗口打开）。
- 回答中带引用的句子末尾显示来源角标，悬停显示来源标题和链接。

**模型切换**

- 输入框上方提供模型选择器：「DeepSeek V4 Flash」和「DeepSeek V4 Pro」，默认 Flash。
- 每条助手消息下方标注生成它所用的模型。

## 5. 非功能需求

| 项目 | 要求 |
| --- | --- |
| 首字延迟 | 后端收到 DeepSeek 的第一个分片后立即转发，不做整段缓冲 |
| 并发 | 后端采用异步 IO，等待上游期间不阻塞其他请求 |
| 配置 | 所有环境相关参数（数据库、密钥、端口）通过环境变量注入，不写入代码 |
| 数据库建表 | 后端启动时自动建表，无需手工执行 SQL |
| 健康检查 | `GET /api/health` 返回 `{"status": "ok"}`，供 Docker 健康检查使用 |
| 跨域 | 生产环境前端与后端同源（Nginx 反向代理）；本地开发由 Vite 代理 `/api` |
| 容器化 | 前端、后端、MySQL 各一个容器，由 Docker Compose 编排；MySQL 数据挂载到命名卷 |

## 6. 安全设计

| 项目 | 措施 |
| --- | --- |
| 密码存储 | bcrypt 哈希，不保存明文 |
| 登录态 | JWT（HS256），有效期 7 天；签名密钥来自环境变量，未配置时后端拒绝启动 |
| 越权防护 | 所有会话、消息查询都以 `user_id` 作为过滤条件 |
| API Key | 只存在于后端环境变量中，永不下发到前端 |
| 错误信息 | 返回给前端的错误信息经过清洗，不包含上游原始响应、堆栈或密钥 |
| 请求校验 | 使用 Pydantic 对用户名、密码、消息长度做约束 |
| SQL 注入 | 全程使用 SQLAlchemy 参数化查询 |
| XSS | Markdown 渲染禁用原始 HTML；链接只允许 `http`、`https`、`mailto` |
| 部署 | `docker compose` 启动后仅暴露前端 80 端口，后端和 MySQL 不对宿主机暴露 |
