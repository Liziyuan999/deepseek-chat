"""会话管理接口测试。"""

import pytest

CONVERSATIONS = "/api/conversations"


async def _register_and_login(client, username: str) -> dict[str, str]:
    register = await client.post("/api/auth/register", json={"username": username, "password": "secret123"})
    assert register.status_code == 201, register.text
    login = await client.post("/api/auth/login", json={"username": username, "password": "secret123"})
    assert login.status_code == 200, login.text
    token = login.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


async def _create(client, headers: dict[str, str], title: str = "") -> dict:
    resp = await client.post(CONVERSATIONS, json={"title": title}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_create_conversation_returns_empty_title(app_client):
    client = app_client.client
    headers = await _register_and_login(client, "alice")
    body = await _create(client, headers)
    assert body["id"] > 0
    assert body["title"] == ""
    assert body["created_at"] and body["updated_at"]


@pytest.mark.asyncio
async def test_conversations_require_login(app_client):
    client = app_client.client
    assert (await client.get(CONVERSATIONS)).status_code == 401
    assert (await client.post(CONVERSATIONS, json={"title": "x"})).status_code == 401
    assert (await client.patch(f"{CONVERSATIONS}/1", json={"title": "x"})).status_code == 401
    assert (await client.delete(f"{CONVERSATIONS}/1")).status_code == 401
    assert (await client.get(f"{CONVERSATIONS}/1/messages")).status_code == 401


@pytest.mark.asyncio
async def test_list_returns_only_own_conversations_newest_first(app_client):
    client = app_client.client
    alice = await _register_and_login(client, "alice")
    bob = await _register_and_login(client, "bob")

    first = await _create(client, alice, "第一个")
    second = await _create(client, alice, "第二个")
    await _create(client, bob, "bob 的会话")

    # 把第一个会话标记为最近活跃，它应排在最前
    async with app_client.engine.begin() as conn:
        await conn.exec_driver_sql(
            "UPDATE conversations SET updated_at = DATE_ADD(NOW(), INTERVAL 1 MINUTE) WHERE id = %s",
            (first["id"],),
        )

    resp = await client.get(CONVERSATIONS, headers=alice)
    assert resp.status_code == 200
    titles = [item["title"] for item in resp.json()]
    assert titles == ["第一个", "第二个"]


@pytest.mark.asyncio
async def test_rename_conversation(app_client):
    client = app_client.client
    headers = await _register_and_login(client, "alice")
    conversation = await _create(client, headers, "旧标题")

    resp = await client.patch(f"{CONVERSATIONS}/{conversation['id']}", json={"title": "新标题"}, headers=headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == "新标题"

    listed = await client.get(CONVERSATIONS, headers=headers)
    assert [item["title"] for item in listed.json()] == ["新标题"]


@pytest.mark.asyncio
async def test_rename_does_not_change_updated_at(app_client):
    client = app_client.client
    headers = await _register_and_login(client, "alice")
    conversation = await _create(client, headers, "旧标题")

    async with app_client.engine.begin() as conn:
        await conn.exec_driver_sql(
            "UPDATE conversations SET updated_at = '2020-01-01 00:00:00' WHERE id = %s",
            (conversation["id"],),
        )

    resp = await client.patch(f"{CONVERSATIONS}/{conversation['id']}", json={"title": "新标题"}, headers=headers)
    assert resp.status_code == 200, resp.text
    # 重命名不算会话活跃，不应改变列表排序依据
    assert resp.json()["updated_at"].startswith("2020-01-01T00:00:00")


@pytest.mark.asyncio
async def test_rename_rejects_blank_title(app_client):
    client = app_client.client
    headers = await _register_and_login(client, "alice")
    conversation = await _create(client, headers, "原标题")

    for title in ("", "   ", "标" * 101):
        resp = await client.patch(f"{CONVERSATIONS}/{conversation['id']}", json={"title": title}, headers=headers)
        assert resp.status_code == 422, title


@pytest.mark.asyncio
async def test_delete_conversation(app_client):
    client = app_client.client
    headers = await _register_and_login(client, "alice")
    conversation = await _create(client, headers)

    resp = await client.delete(f"{CONVERSATIONS}/{conversation['id']}", headers=headers)
    assert resp.status_code == 204
    assert (await client.get(CONVERSATIONS, headers=headers)).json() == []


@pytest.mark.asyncio
async def test_deleting_conversation_deletes_its_messages(app_client):
    client = app_client.client
    headers = await _register_and_login(client, "alice")
    conversation = await _create(client, headers)
    conversation_id = conversation["id"]

    async with app_client.engine.begin() as conn:
        await conn.exec_driver_sql(
            "INSERT INTO messages (conversation_id, role, content) VALUES (%s, 'user', '你好')",
            (conversation_id,),
        )

    assert (await client.delete(f"{CONVERSATIONS}/{conversation_id}", headers=headers)).status_code == 204

    async with app_client.engine.connect() as conn:
        count = (await conn.exec_driver_sql("SELECT COUNT(*) FROM messages")).scalar()
    assert count == 0


@pytest.mark.asyncio
async def test_user_cannot_access_another_users_conversation(app_client):
    client = app_client.client
    alice = await _register_and_login(client, "alice")
    mallory = await _register_and_login(client, "mallory")
    conversation = await _create(client, alice, "alice 的私有会话")
    path = f"{CONVERSATIONS}/{conversation['id']}"

    # 读取、重命名、删除都应返回 404，不泄露会话是否存在
    assert (await client.get(f"{path}/messages", headers=mallory)).status_code == 404
    assert (await client.patch(path, json={"title": "被改名"}, headers=mallory)).status_code == 404
    assert (await client.delete(path, headers=mallory)).status_code == 404

    # 会话保持原样
    listed = await client.get(CONVERSATIONS, headers=alice)
    assert [item["title"] for item in listed.json()] == ["alice 的私有会话"]


@pytest.mark.asyncio
async def test_missing_conversation_returns_404(app_client):
    client = app_client.client
    headers = await _register_and_login(client, "alice")
    assert (await client.get(f"{CONVERSATIONS}/999999/messages", headers=headers)).status_code == 404
    assert (await client.patch(f"{CONVERSATIONS}/999999", json={"title": "x"}, headers=headers)).status_code == 404
    assert (await client.delete(f"{CONVERSATIONS}/999999", headers=headers)).status_code == 404


@pytest.mark.asyncio
async def test_messages_returned_in_order(app_client):
    client = app_client.client
    headers = await _register_and_login(client, "alice")
    conversation = await _create(client, headers)
    conversation_id = conversation["id"]

    async with app_client.engine.begin() as conn:
        for role, content in (("user", "第一问"), ("assistant", "第一答"), ("user", "第二问")):
            await conn.exec_driver_sql(
                "INSERT INTO messages (conversation_id, role, content, reasoning_content, model) VALUES (%s, %s, %s, %s, %s)",
                (conversation_id, role, content, "思考" if role == "assistant" else None, "deepseek-flash" if role == "assistant" else None),
            )

    resp = await client.get(f"{CONVERSATIONS}/{conversation_id}/messages", headers=headers)
    assert resp.status_code == 200
    messages = resp.json()
    assert [m["content"] for m in messages] == ["第一问", "第一答", "第二问"]
    assert messages[1]["reasoning_content"] == "思考"
    assert messages[1]["model"] == "deepseek-flash"
    assert messages[0]["reasoning_content"] is None
