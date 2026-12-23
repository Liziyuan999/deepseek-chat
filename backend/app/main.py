"""应用入口：创建 FastAPI 实例，启动时建表，注册路由。"""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.db import Base, engine
from app.routers import auth, chat, conversations


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 启动时按模型定义建表（已存在的表不会重建）
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield
    finally:
        await engine.dispose()


app = FastAPI(title="DeepSeek 聊天页面 API", version="1.0.0", lifespan=lifespan)

# 本地开发时前端运行在 Vite 的端口，需要允许跨域；生产环境前后端同源
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(conversations.router)
app.include_router(chat.router)


@app.get("/api/health", tags=["health"])
async def health() -> dict[str, str]:
    return {"status": "ok"}
