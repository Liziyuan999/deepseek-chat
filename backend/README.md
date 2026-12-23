# 后端

DeepSeek 聊天页面的后端，基于 FastAPI、SQLAlchemy 和 MySQL。

## 配置

```bash
cp .env.example .env
```

然后编辑 `.env`，至少填写 `SECRET_KEY` 和 `DEEPSEEK_API_KEY`。

## 本地开发

```bash
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt -r requirements-dev.txt   # Windows
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt      # Linux / macOS

uvicorn app.main:app --reload --port 8000
```

接口文档：`http://127.0.0.1:8000/docs`

## 测试

```bash
pytest
```

测试会在临时目录启动一个一次性的 MySQL 8.0 实例，结束后自动关闭并删除，不影响本机已有的数据库。MySQL 不在默认位置时，用环境变量 `TEST_MYSQL_BASEDIR` 指定安装目录。

## 目录结构

```
app/
├── main.py      应用入口
├── config.py    配置
├── db.py        数据库连接
├── models.py    数据表定义
├── schemas.py   请求与响应模型
├── security.py  密码哈希与 JWT
├── deps.py      公共依赖
├── routers/     接口
└── services/    业务逻辑
```
