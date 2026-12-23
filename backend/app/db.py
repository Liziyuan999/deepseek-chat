"""数据库连接：异步引擎与会话工厂。"""

from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def make_engine(database_url: str | None = None):
    """创建异步引擎。参数为空时使用配置中的连接串。"""
    url = database_url or get_settings().database_url
    kwargs: dict = {"echo": False, "pool_pre_ping": True}
    if not url.startswith("sqlite"):
        # MySQL 默认 8 小时断开空闲连接，定期回收避免拿到已失效的连接
        kwargs["pool_recycle"] = 2800
    return create_async_engine(url, **kwargs)


def make_session_factory(engine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False, autoflush=False)


engine = make_engine()
SessionLocal = make_session_factory(engine)


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """FastAPI 依赖：供流式响应等无法依赖请求会话的场景创建独立的数据库会话。"""
    return SessionLocal


async def get_db() -> AsyncIterator[AsyncSession]:
    """FastAPI 依赖：为每个请求提供一个数据库会话，请求结束后关闭。"""
    async with SessionLocal() as session:
        yield session
