# DeepSeek 聊天页面

使用 React + FastAPI + MySQL 实现的 DeepSeek 聊天页面，支持用户登录注册、SSE 流式对话、会话管理、深度思考、联网搜索、Markdown 流式渲染以及 Flash / V4 Pro 模型切换。

## 功能

- 用户注册、登录（JWT 鉴权，bcrypt 存储密码）
- SSE 流式输出，可随时停止生成
- 会话列表、新建会话、重命名、删除、历史消息
- 深度思考：思考过程流式展示，可折叠的「已深度思考」区块
- 联网搜索：搜索步骤、来源卡片、回答中的引用角标
- Markdown 流式渲染：GFM 表格/任务列表/删除线、代码高亮与复制
- 模型切换：DeepSeek V4 Flash / DeepSeek V4 Pro

## 技术栈

| 层次 | 技术 |
| --- | --- |
| 前端 | React 19 + TypeScript + Vite，构建产物由 Nginx 托管 |
| 后端 | FastAPI + SQLAlchemy (async) + PyMySQL (aiomysql) |
| 数据库 | MySQL 8.0 |
| 部署 | Docker + Docker Compose |

## 文档

- [规格设计文件](docs/SPEC.md)
- [计划文档](docs/PLAN.md)
- [Git Flow 分支规范](docs/GITFLOW.md)

## Docker Compose 部署

三个容器：`frontend`（Nginx，对外暴露端口）、`backend`（FastAPI）、`mysql`（数据持久化到命名卷 `mysql_data`）。

```bash
cp .env.example .env
# 编辑 .env，至少填写 SECRET_KEY 与 DEEPSEEK_API_KEY
docker compose up -d --build
```

启动后访问 `http://localhost`（或 `.env` 中的 `FRONTEND_PORT`）。后端启动时自动建表，无需手工执行 SQL。

```bash
docker compose ps          # 查看三个容器状态
docker compose logs -f     # 查看日志
docker compose down        # 停止并移除容器（保留数据卷）
```

## 本地开发

后端：

```bash
cd backend
cp .env.example .env       # 填写 SECRET_KEY、DEEPSEEK_API_KEY
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt -r requirements-dev.txt   # Windows
uvicorn app.main:app --reload --port 8000
```

前端：

```bash
cd frontend
npm install
npm run dev                # http://localhost:5173，/api 代理到 127.0.0.1:8000
```

## 测试

```bash
# 后端（需要本机有 MySQL 8.0，测试会启动一次性的临时实例）
cd backend && .venv/Scripts/python -m pytest

# 前端
cd frontend && npm test && npm run build
```
