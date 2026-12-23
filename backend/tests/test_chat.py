"""流式对话接口测试。"""

import asyncio
import json

import pytest
from sqlalchemy import select

from app.config import clear_settings_cache
from app.models import Conversation, Message, User
from app.routers import chat as chat_router
from app.schemas import ChatRequest
from app.security import hash_password
from app.services import deepseek
from app.services.deepseek import StreamDelta, UpstreamError
from tests.mock_deepseek import (
    SEARCH_ANSWER,
    SEARCH_TOOL_CALLS,
    MockDeepSeekServer,
    content_chunks,
    reasoning_chunks,
    search_chunks,
)

CHAT = "/api/chat/stream"
CONVERSATIONS = "/api/conversations"


async def _register_and_login(client, username: str = "alice") -> dict[str, str]:
    register = await client.post("/api/auth/register", json={"username": username, "password": "secret123"})
    assert register.status_code == 201, register.text
    login = await client.post("/api/auth/login", json={"username": username, "password": "secret123"})
    assert login.status_code == 200, login.text
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def parse_sse(text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in text.replace("\r\n", "\n").split("\n\n"):
        if not block.strip():
            continue
        event = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        events.append((event, json.loads("\n".join(data_lines))))
    return events


@pytest.mark.asyncio
async def test_chat_requires_login(app_client):
    resp = await app_client.client.post(CHAT, json={"content": "你好"})
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_chat_returns_404_for_other_users_conversation(app_client, chat_upstream):
    client = app_client.client
    alice = await _register_and_login(client, "alice")
    bob = await _register_and_login(client, "bob")
    created = await client.post(CONVERSATIONS, json={"title": "alice 的会话"}, headers=alice)
    conversation_id = created.json()["id"]

    resp = await client.post(CHAT, json={"conversation_id": conversation_id, "content": "你好"}, headers=bob)
    assert resp.status_code == 404
    assert resp.json()["detail"] == "会话不存在"
    assert chat_upstream.state.stream_requests == []


@pytest.mark.asyncio
async def test_new_conversation_streams_and_persists(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    chat_upstream.state.chunks = content_chunks("你", "好！")
    chat_upstream.state.title_content = "问候标题"

    resp = await client.post(CHAT, json={"content": "你好"}, headers=headers)
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")

    events = parse_sse(resp.text)
    names = [name for name, _ in events]
    assert names[0] == "meta"
    assert names[-1] == "done"
    assert names.count("content_delta") == 2

    meta = events[0][1]
    conversation_id = meta["conversation_id"]
    assert isinstance(conversation_id, int) and conversation_id > 0
    assert meta["user_message"]["role"] == "user"
    assert meta["user_message"]["content"] == "你好"
    assert meta["model"] == "deepseek-flash"
    assert meta["deep_thinking"] is True
    assert meta["web_search"] is False

    assert "".join(data["delta"] for name, data in events if name == "content_delta") == "你好！"
    done = events[-1][1]
    message = done["message"]
    assert message["role"] == "assistant"
    assert message["content"] == "你好！"
    assert message["model"] == "deepseek-flash"
    assert message["finish_reason"] == "stop"
    assert isinstance(message["id"], int)
    assert done["title"] == "问候标题"

    # 上游收到完整的模型、历史与流式参数
    stream_request = chat_upstream.state.stream_requests[0]
    assert stream_request["model"] == "deepseek-flash"
    assert stream_request["stream"] is True
    assert stream_request["messages"] == [{"role": "user", "content": "你好"}]
    # 首轮成功结束后生成标题
    assert len(chat_upstream.state.title_requests) == 1
    assert "你好" in chat_upstream.state.title_requests[0]["messages"][0]["content"]

    # 会话与两条消息都已入库
    listed = (await client.get(CONVERSATIONS, headers=headers)).json()
    assert [(item["id"], item["title"]) for item in listed] == [(conversation_id, "问候标题")]
    history = (await client.get(f"{CONVERSATIONS}/{conversation_id}/messages", headers=headers)).json()
    assert [(m["role"], m["content"]) for m in history] == [("user", "你好"), ("assistant", "你好！")]


@pytest.mark.asyncio
async def test_existing_conversation_sends_history_upstream(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    chat_upstream.state.chunks = content_chunks("第一答")
    first = await client.post(CHAT, json={"content": "第一问"}, headers=headers)
    conversation_id = parse_sse(first.text)[0][1]["conversation_id"]

    chat_upstream.state.chunks = content_chunks("第二答")
    chat_upstream.state.title_content = "不应覆盖"
    second = await client.post(
        CHAT,
        json={"conversation_id": conversation_id, "content": "第二问", "model": "deepseek-v4-pro"},
        headers=headers,
    )
    events = parse_sse(second.text)
    assert events[0][0] == "meta"
    assert events[0][1]["conversation_id"] == conversation_id
    assert events[-1][1]["message"]["model"] == "deepseek-v4-pro"
    # 第二轮不重新生成标题，沿用首轮标题
    assert events[-1][1]["title"] == "模拟生成的标题"
    assert len(chat_upstream.state.title_requests) == 1

    # 模型切换：每次请求把所选模型传给上游
    assert chat_upstream.state.stream_requests[0]["model"] == "deepseek-flash"
    assert chat_upstream.state.stream_requests[1]["model"] == "deepseek-v4-pro"

    upstream_messages = chat_upstream.state.stream_requests[1]["messages"]
    assert [(m["role"], m["content"]) for m in upstream_messages] == [
        ("user", "第一问"),
        ("assistant", "第一答"),
        ("user", "第二问"),
    ]
    history = (await client.get(f"{CONVERSATIONS}/{conversation_id}/messages", headers=headers)).json()
    assert [m["content"] for m in history] == ["第一问", "第一答", "第二问", "第二答"]


@pytest.mark.asyncio
async def test_reasoning_deltas_are_streamed_and_saved(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    chat_upstream.state.chunks = reasoning_chunks(("思", "考"), ("答", "案"))

    resp = await client.post(CHAT, json={"content": "问题", "deep_thinking": True}, headers=headers)
    events = parse_sse(resp.text)
    names = [name for name, _ in events]
    assert names == ["meta", "reasoning_delta", "reasoning_delta", "content_delta", "content_delta", "done"]
    assert "".join(data["delta"] for name, data in events if name == "reasoning_delta") == "思考"
    done_message = events[-1][1]["message"]
    assert done_message["content"] == "答案"
    assert done_message["reasoning_content"] == "思考"
    assert chat_upstream.state.stream_requests[0]["thinking"] == {"type": "enabled"}


@pytest.mark.asyncio
async def test_deep_thinking_disabled_turns_off_reasoning(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    # 即使上游误发了思考内容，关闭开关时也不应转发或保存
    chat_upstream.state.chunks = reasoning_chunks(("不该出现",), ("直接回答",))

    resp = await client.post(
        CHAT, json={"content": "问题", "deep_thinking": False}, headers=headers
    )
    events = parse_sse(resp.text)
    names = [name for name, _ in events]
    assert "reasoning_delta" not in names
    assert events[0][1]["deep_thinking"] is False
    assert "".join(data["delta"] for name, data in events if name == "content_delta") == "直接回答"
    done_message = events[-1][1]["message"]
    assert done_message["content"] == "直接回答"
    assert done_message["reasoning_content"] is None
    assert chat_upstream.state.stream_requests[0]["thinking"] == {"type": "disabled"}

    conversation_id = events[0][1]["conversation_id"]
    history = (await client.get(f"{CONVERSATIONS}/{conversation_id}/messages", headers=headers)).json()
    assert history[1]["reasoning_content"] is None


@pytest.mark.asyncio
async def test_title_falls_back_to_first_30_chars_when_generation_fails(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    chat_upstream.state.chunks = content_chunks("好的")
    chat_upstream.state.title_status = 500
    content = "很长的首条消息" * 7

    resp = await client.post(CHAT, json={"content": content}, headers=headers)
    done = parse_sse(resp.text)[-1][1]
    assert done["title"] == content[:30]


@pytest.mark.asyncio
async def test_existing_title_is_not_overwritten(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    created = await client.post(CONVERSATIONS, json={"title": "手动标题"}, headers=headers)
    conversation_id = created.json()["id"]
    chat_upstream.state.chunks = content_chunks("回答")
    chat_upstream.state.title_content = "模型标题"

    resp = await client.post(CHAT, json={"conversation_id": conversation_id, "content": "问题"}, headers=headers)
    done = parse_sse(resp.text)[-1][1]
    assert done["title"] == "手动标题"
    listed = (await client.get(CONVERSATIONS, headers=headers)).json()
    assert listed[0]["title"] == "手动标题"


@pytest.mark.asyncio
async def test_upstream_error_status_returns_error_event(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    chat_upstream.state.stream_status = 401

    resp = await client.post(CHAT, json={"content": "你好"}, headers=headers)
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(resp.text)
    assert [name for name, _ in events] == ["meta", "error"]
    error = events[1][1]
    assert error["code"] == "upstream_error"
    assert error["message"] == "模型服务鉴权失败，请检查 API Key 配置"
    # 不泄露密钥或上游原始响应
    assert "test-key" not in resp.text
    assert "secret upstream details" not in resp.text

    conversation_id = events[0][1]["conversation_id"]
    history = (await client.get(f"{CONVERSATIONS}/{conversation_id}/messages", headers=headers)).json()
    assert [m["role"] for m in history] == ["user"]
    # 出错时不生成标题
    assert chat_upstream.state.title_requests == []


@pytest.mark.asyncio
async def test_missing_api_key_returns_error_event(app_client, chat_upstream, monkeypatch):
    client = app_client.client
    headers = await _register_and_login(client)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "")
    clear_settings_cache()

    resp = await client.post(CHAT, json={"content": "你好"}, headers=headers)
    events = parse_sse(resp.text)
    assert [name for name, _ in events] == ["meta", "error"]
    assert events[1][1] == {"code": "upstream_error", "message": "未配置 DeepSeek API Key"}
    assert chat_upstream.state.stream_requests == []


@pytest.mark.asyncio
async def test_midstream_error_saves_partial_reply(app_client, chat_upstream, monkeypatch):
    client = app_client.client
    headers = await _register_and_login(client)

    async def failing_stream(**kwargs):
        yield StreamDelta(content="已经生成的部分")
        yield StreamDelta(reasoning="部分思考")
        raise UpstreamError("无法连接模型服务，请稍后重试")

    monkeypatch.setattr(deepseek, "stream_completion", failing_stream)

    resp = await client.post(CHAT, json={"content": "你好"}, headers=headers)
    events = parse_sse(resp.text)
    names = [name for name, _ in events]
    assert names[0] == "meta"
    assert names[-1] == "error"
    assert names.count("content_delta") == 1
    assert events[-1][1] == {"code": "upstream_error", "message": "无法连接模型服务，请稍后重试"}

    conversation_id = events[0][1]["conversation_id"]
    history = (await client.get(f"{CONVERSATIONS}/{conversation_id}/messages", headers=headers)).json()
    assert [(m["role"], m["content"], m["finish_reason"]) for m in history] == [
        ("user", "你好", None),
        ("assistant", "已经生成的部分", "stopped"),
    ]
    assert history[1]["reasoning_content"] == "部分思考"
    # 出错的首轮不生成标题
    listed = (await client.get(CONVERSATIONS, headers=headers)).json()
    assert listed[0]["title"] == ""


@pytest.mark.asyncio
async def test_client_disconnect_stops_upstream_and_saves_partial(app_client, chat_upstream, monkeypatch):
    upstream_closed = asyncio.Event()

    async def slow_stream(**kwargs):
        try:
            yield StreamDelta(content="第一段")
            # 模拟上游还在持续生成，直到被取消
            await asyncio.sleep(30)
            yield StreamDelta(content="不会收到")
        finally:
            upstream_closed.set()

    monkeypatch.setattr(deepseek, "stream_completion", slow_stream)

    async with app_client.session_factory() as db:
        user = User(username="alice", password_hash=hash_password("secret123"))
        db.add(user)
        await db.commit()
        await db.refresh(user)

        response = await chat_router.chat_stream(
            ChatRequest(content="你好"), user, db, app_client.session_factory
        )
        iterator = response.body_iterator
        meta_raw = await anext(iterator)
        delta_raw = await anext(iterator)
        assert "event: meta" in meta_raw
        assert "第一段" in delta_raw

        # 模拟前端中断连接：关闭响应流
        await iterator.aclose()

    await asyncio.wait_for(upstream_closed.wait(), timeout=2)

    async with app_client.session_factory() as db:
        conversation = (await db.execute(select(Conversation))).scalar_one()
        messages = (await db.execute(select(Message).order_by(Message.id))).scalars().all()
    assert [m.role for m in messages] == ["user", "assistant"]
    assert messages[1].content == "第一段"
    assert messages[1].finish_reason == "stopped"
    assert conversation.title == ""


@pytest.mark.asyncio
async def test_web_search_streams_tool_events_and_saves_citations(
    app_client, chat_upstream: MockDeepSeekServer
):
    client = app_client.client
    headers = await _register_and_login(client)
    chat_upstream.state.chunks = search_chunks()

    resp = await client.post(
        CHAT,
        json={"content": "2026 年诺贝尔物理学奖得主是谁？", "web_search": True},
        headers=headers,
    )
    events = parse_sse(resp.text)
    names = [name for name, _ in events]
    assert names == [
        "meta",
        "reasoning_delta",
        "tool",
        "tool",
        "content_delta",
        "done",
    ]
    assert events[0][1]["web_search"] is True

    # 开启联网搜索时向上游声明联网工具
    request = chat_upstream.state.stream_requests[0]
    assert request["tools"] == [{"type": "deepseek_web_search"}, {"type": "deepseek_read_url"}]

    # 搜索开始：带完整 action
    started = events[2][1]
    assert started == {
        "step": 0,
        "status": "started",
        "action": {"type": "search", "queries": ["2026 诺贝尔物理学奖"]},
    }
    # 搜索完成：上游未重复 action 时沿用开始事件里的 action，并附带来源
    completed = events[3][1]
    assert completed["status"] == "completed"
    assert completed["action"] == started["action"]
    assert completed["sources"][0]["url"] == "https://example.com/news"
    assert completed["sources"][0]["site_name"] == "Example News"

    done = events[-1][1]
    message = done["message"]
    assert message["content"] == SEARCH_ANSWER
    assert message["tool_calls"] == SEARCH_TOOL_CALLS
    assert message["annotations"] == [
        {
            "url": "https://example.com/news",
            "title": "2026 年诺贝尔物理学奖揭晓",
            "start_index": 0,
            "end_index": 13,
        }
    ]

    conversation_id = events[0][1]["conversation_id"]
    history = (await client.get(f"{CONVERSATIONS}/{conversation_id}/messages", headers=headers)).json()
    assert history[1]["tool_calls"] == SEARCH_TOOL_CALLS
    assert history[1]["annotations"] == message["annotations"]


@pytest.mark.asyncio
async def test_web_search_disabled_does_not_declare_tools(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    chat_upstream.state.chunks = content_chunks("回答")

    resp = await client.post(CHAT, json={"content": "问题", "web_search": False}, headers=headers)
    events = parse_sse(resp.text)
    assert "tool" not in [name for name, _ in events]
    assert "tools" not in chat_upstream.state.stream_requests[0]
    assert events[-1][1]["message"]["tool_calls"] is None
    assert events[-1][1]["message"]["annotations"] is None


@pytest.mark.asyncio
async def test_server_tool_calls_are_passed_back_in_history(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    chat_upstream.state.chunks = search_chunks()
    first = await client.post(CHAT, json={"content": "第一问", "web_search": True}, headers=headers)
    conversation_id = parse_sse(first.text)[0][1]["conversation_id"]

    chat_upstream.state.chunks = content_chunks("第二答")
    await client.post(
        CHAT,
        json={"conversation_id": conversation_id, "content": "第二问", "web_search": True},
        headers=headers,
    )
    # 模型切换：每次请求把所选模型传给上游
    assert chat_upstream.state.stream_requests[0]["model"] == "deepseek-flash"
    assert chat_upstream.state.stream_requests[1]["model"] == "deepseek-v4-pro"

    upstream_messages = chat_upstream.state.stream_requests[1]["messages"]
    assert [(m["role"], m["content"]) for m in upstream_messages] == [
        ("user", "第一问"),
        ("assistant", SEARCH_ANSWER),
        ("user", "第二问"),
    ]
    assert upstream_messages[1]["server_tool_calls"] == SEARCH_TOOL_CALLS


def test_normalize_annotations_accepts_flat_and_nested():
    assert deepseek.normalize_annotations(
        [
            {"type": "url_citation", "url_citation": {"url": "https://a.com", "title": "A", "start_index": 0, "end_index": 2}},
            {"url": "https://b.com", "start_index": 3, "end_index": 4},
            {"url": "https://c.com"},
            "bad",
        ]
    ) == [
        {"url": "https://a.com", "title": "A", "start_index": 0, "end_index": 2},
        {"url": "https://b.com", "title": "https://b.com", "start_index": 3, "end_index": 4},
    ]


@pytest.mark.asyncio
async def test_unknown_model_is_rejected(app_client, chat_upstream: MockDeepSeekServer):
    client = app_client.client
    headers = await _register_and_login(client)
    resp = await client.post(CHAT, json={"content": "你好", "model": "unknown-model"}, headers=headers)
    assert resp.status_code == 422
    assert chat_upstream.state.stream_requests == []
