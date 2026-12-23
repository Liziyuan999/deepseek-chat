"""认证接口测试。"""

import os
from datetime import UTC, datetime, timedelta

import pytest
from jose import jwt

from app.security import create_access_token
REGISTER = "/api/auth/register"
LOGIN = "/api/auth/login"
ME = "/api/auth/me"


async def _register(client, username: str, password: str = "secret123"):
    return await client.post(REGISTER, json={"username": username, "password": password})


async def _login(client, username: str, password: str = "secret123"):
    return await client.post(LOGIN, json={"username": username, "password": password})


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_register_returns_created_user(app_client):
    resp = await _register(app_client.client, "alice")
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["username"] == "alice"
    assert isinstance(body["id"], int) and body["id"] > 0
    assert "password" not in body and "password_hash" not in body


@pytest.mark.asyncio
async def test_register_rejects_duplicate_username(app_client):
    client = app_client.client
    assert (await _register(client, "alice")).status_code == 201
    resp = await _register(client, "alice")
    assert resp.status_code == 409
    assert "已被占用" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_register_rejects_invalid_input(app_client):
    client = app_client.client
    cases = [
        {"username": "ab", "password": "secret123"},  # 用户名太短
        {"username": "a" * 33, "password": "secret123"},  # 用户名太长
        {"username": "alice", "password": "123"},  # 密码太短
        {"username": "   ", "password": "secret123"},  # 用户名为空白
        {"username": "alice", "password": "密" * 30},  # 密码超过 72 字节
    ]
    for payload in cases:
        resp = await client.post(REGISTER, json=payload)
        assert resp.status_code == 422, payload


@pytest.mark.asyncio
async def test_login_success_returns_token(app_client):
    client = app_client.client
    await _register(client, "alice")
    resp = await _login(client, "alice")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["token_type"] == "bearer"
    assert body["user"]["username"] == "alice"
    assert len(body["access_token"]) > 20


@pytest.mark.asyncio
async def test_login_fails_with_wrong_password(app_client):
    client = app_client.client
    await _register(client, "alice")
    resp = await _login(client, "alice", "wrong-password")
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_login_fails_with_unknown_username(app_client):
    resp = await _login(app_client.client, "nobody")
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_me_requires_token(app_client):
    resp = await app_client.client.get(ME)
    assert resp.status_code == 401
    assert resp.headers.get("www-authenticate") == "Bearer"


@pytest.mark.asyncio
async def test_me_rejects_invalid_token(app_client):
    client = app_client.client
    assert (await client.get(ME, headers=_auth("not-a-token"))).status_code == 401
    assert (await client.get(ME, headers=_auth(""))).status_code == 401


@pytest.mark.asyncio
async def test_me_rejects_token_signed_with_other_key(app_client):
    forged = jwt.encode({"sub": "1"}, "another-secret-key-0000000000", algorithm="HS256")
    resp = await app_client.client.get(ME, headers=_auth(forged))
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_me_rejects_expired_token(app_client):
    expired = jwt.encode(
        {"sub": "1", "exp": datetime.now(UTC) - timedelta(seconds=1)},
        os.environ["SECRET_KEY"],
        algorithm="HS256",
    )
    resp = await app_client.client.get(ME, headers=_auth(expired))
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_me_returns_current_user(app_client):
    client = app_client.client
    await _register(client, "alice")
    token = (await _login(client, "alice")).json()["access_token"]
    resp = await client.get(ME, headers=_auth(token))
    assert resp.status_code == 200
    assert resp.json()["username"] == "alice"


@pytest.mark.asyncio
async def test_me_rejects_token_for_deleted_user(app_client):
    client = app_client.client
    await _register(client, "alice")
    token = (await _login(client, "alice")).json()["access_token"]

    async with app_client.engine.begin() as conn:
        await conn.exec_driver_sql("DELETE FROM users WHERE username = 'alice'")

    resp = await client.get(ME, headers=_auth(token))
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_token_for_nonexistent_user_is_rejected(app_client):
    token = create_access_token(999999)
    resp = await app_client.client.get(ME, headers=_auth(token))
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_password_is_stored_hashed(app_client):
    client = app_client.client
    await _register(client, "alice", "secret123")
    async with app_client.engine.connect() as conn:
        row = (await conn.exec_driver_sql("SELECT password_hash FROM users")).first()
    stored = row[0]
    assert stored != "secret123"
    assert stored.startswith("$2b$")


async def test_health(app_client):
    resp = await app_client.client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}
