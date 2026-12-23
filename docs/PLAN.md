# 计划文档

> 版本：1.0  
> 日期：2026-12-23  
> 关联文档：[规格设计文件](./SPEC.md)、[分支规范](./GITFLOW.md)

## 1. 目标

按 [SPEC.md](./SPEC.md) 完成一个可用的 DeepSeek 聊天页面：登录注册、SSE 流式对话、会话管理、深度思考、联网搜索、Markdown 流式渲染、模型切换，并用 Docker Compose 完成三容器部署。开发过程严格遵守 [GITFLOW.md](./GITFLOW.md)。

## 2. 任务拆解

每个任务对应一个 feature 分支，从 `dev` 创建，完成后合并回 `dev`。

| # | 任务 | 分支 | 内容 | 验收标准 |
| --- | --- | --- | --- | --- |
| 0 | 项目初始化 | `feature/project-scaffold` | 前后端工程脚手架、配置文件、规格与计划文档 | 前后端均可启动；文档齐全 |
| 1 | 用户认证 | `feature/auth` | 数据表、注册、登录、JWT 鉴权 | 注册、登录接口测试通过；受保护接口无令牌返回 401 |
| 2 | 会话管理 | `feature/conversation-management` | 会话列表、新建、重命名、删除、历史消息 | 接口测试通过；无法访问他人会话 |
| 3 | 流式对话 | `feature/sse-chat` | 对话接口、DeepSeek 流式转发、前端聊天页、Markdown 流式渲染、标题自动生成 | 回答逐字显示；Markdown 与代码块正确渲染 |
| 4 | 深度思考 | `feature/deep-thinking` | 深度思考开关、思考过程流式展示 | 开关生效；思考过程可折叠展示 |
| 5 | 联网搜索 | `feature/web-search` | 联网搜索开关、搜索步骤、来源与引用展示 | 开关生效；显示搜索过程与来源 |
| 6 | 模型切换 | `feature/model-switch` | Flash 与 V4 Pro 选择器，请求携带模型参数 | 切换后新回答使用所选模型 |
| 7 | 容器化部署 | `feature/docker-deploy` | 前后端 Dockerfile、Nginx 配置、Docker Compose 编排 | `docker compose up -d` 启动三个容器并可访问 |
| 8 | 发布 | — | 推送 `dev`，提交 PR 合并到 `main` | PR 合并；`main` 分支保护已配置 |

## 3. 依赖关系

```text
0 项目初始化
└─ 1 用户认证
   └─ 2 会话管理
      └─ 3 流式对话
         ├─ 4 深度思考
         ├─ 5 联网搜索
         └─ 6 模型切换
            └─ 7 容器化部署
               └─ 8 发布
```

任务 4、5、6 都依赖任务 3，彼此之间没有依赖，按顺序逐个完成。

## 4. 验证方式

| 层次 | 方式 |
| --- | --- |
| 后端 | `pytest` 接口测试：认证、会话权限、对话事件流 |
| 上游联调 | 本地模拟的 DeepSeek 流式服务，覆盖正常输出、思考、搜索、中途出错等场景 |
| 前端 | 生产构建通过；浏览器中逐项手动验证规格文件第 4 章的功能点 |
| 部署 | `docker compose config` 校验编排文件；有 Docker 环境时实际启动验证 |

## 5. 风险与应对

| 风险 | 应对 |
| --- | --- |
| 没有可用的 DeepSeek API Key，无法验证真实调用 | 密钥通过环境变量注入；用模拟上游验证完整链路；提供真实 Key 后只需改配置 |
| 本机未安装 Docker | 先完成 Dockerfile 与 Compose 文件并做静态校验；安装 Docker 后再实际构建验证 |
| DeepSeek 接口行为与文档不一致 | 解析上游分片时对缺失字段做容错；记录未识别的分片结构，便于排查 |

## 6. 进度记录

| 日期 | 任务 | 分支 | 状态 |
| --- | --- | --- | --- |
| 2026-12-23 | 0 项目初始化：规格设计、分支规范、计划文档、前后端脚手架 | `feature/project-scaffold` | 已完成 |
| 2026-12-23 | 1 用户认证：注册、登录、JWT 鉴权、登录与注册页面 | `feature/auth` | 已完成 |
| 2026-12-23 | 2 会话管理：会话列表、新建、重命名、删除、历史消息、聊天页侧边栏 | `feature/conversation-management` | 已完成 |
| 2026-12-23 | 3 流式对话：SSE 对话接口、DeepSeek 流式转发、标题自动生成、聊天页与 Markdown 流式渲染 | `feature/sse-chat` | 已完成 |
| 2026-12-23 | 4 深度思考：深度思考开关、思考过程流式展示、可折叠思考区块 | `feature/deep-thinking` | 已完成 |
| 2026-12-23 | 5 联网搜索：联网搜索开关、搜索步骤与来源卡片、回答引用角标、工具调用记录回传 | `feature/web-search` | 已完成 |
| 2026-12-23 | 6 模型切换：Flash 与 V4 Pro 选择器、请求携带模型参数、消息下方标注模型 | `feature/model-switch` | 已完成 |
| 2026-12-23 | 7 容器化部署：前后端 Dockerfile、Nginx 配置与反向代理、Docker Compose 三容器编排 | `feature/docker-deploy` | 已完成（本机未安装 Docker，仅完成文件与静态校验，需在有 Docker 的环境执行 `docker compose up -d --build` 验证） |
