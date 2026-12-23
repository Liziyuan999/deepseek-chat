"""pytest fixture：临时 MySQL 实例和连接到它的测试客户端。"""

import os
import secrets
from types import SimpleNamespace
from typing import Any, Iterator

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from tests.mock_deepseek import MockDeepSeekServer
from tests.mysql_server import EphemeralMySQL, find_mysqld_dir

os.environ.setdefault("SECRET_KEY", "test-secret-key-0123456789")


@pytest.fixture
def mock_deepseek() -> Iterator[MockDeepSeekServer]:
    """启动模拟的 DeepSeek 上游服务。"""
    server = MockDeepSeekServer()
    server.start()
    try:
        yield server
    finally:
        server.stop()


@pytest.fixture
def chat_upstream(mock_deepseek: MockDeepSeekServer, monkeypatch: pytest.MonkeyPatch) -> Iterator[MockDeepSeekServer]:
    """把后端配置指向模拟的 DeepSeek 服务。"""
    from app.config import clear_settings_cache

    monkeypatch.setenv("DEEPSEEK_BASE_URL", mock_deepseek.base_url)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    clear_settings_cache()
    try:
        yield mock_deepseek
    finally:
        clear_settings_cache()


@pytest.fixture(scope="session")
def mysql_server() -> Iterator[EphemeralMySQL]:
    """整个测试会话共用一个一次性的 MySQL 实例。"""
    server = EphemeralMySQL(find_mysqld_dir())
    server.start()
    try:
        yield server
    finally:
        server.stop()


@pytest_asyncio.fixture
async def app_client(mysql_server: EphemeralMySQL) -> Any:
    """测试客户端。每个测试使用独立的空数据库。"""
    from app import db as db_module
    from app.db import Base
    from app.main import app as fastapi_app

    db_name = f"t_{secrets.token_hex(6)}"
    mysql_server.create_database(db_name)

    engine = db_module.make_engine(mysql_server.database_url(db_name))
    session_factory = db_module.make_session_factory(engine)

    async def _override_get_db():
        async with session_factory() as session:
            yield session

    fastapi_app.dependency_overrides[db_module.get_db] = _override_get_db
    fastapi_app.dependency_overrides[db_module.get_session_factory] = lambda: session_factory
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=fastapi_app), base_url="http://test"
        ) as client:
            yield SimpleNamespace(client=client, engine=engine, session_factory=session_factory)
    finally:
        await engine.dispose()
        fastapi_app.dependency_overrides.clear()
