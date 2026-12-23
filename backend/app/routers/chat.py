"""对话接口：把 DeepSeek 的流式输出解析后以 SSE 转发给前端。"""

import json
import logging
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Annotated

import anyio
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import get_settings
from app.db import get_db, get_session_factory
from app.deps import CurrentUser
from app.models import Conversation, Message
from app.schemas import ChatRequest, MessageOut
from app.services import deepseek
from app.services.deepseek import UpstreamError

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/chat", tags=["chat"])

DbSession = Annotated[AsyncSession, Depends(get_db)]
SessionFactory = Annotated[async_sessionmaker[AsyncSession], Depends(get_session_factory)]


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _to_upstream_messages(
    history: list[tuple[str, str, list | None]],
) -> list[dict]:
    messages: list[dict] = []
    for role, content, tool_calls in history:
        if role not in ("user", "assistant"):
            continue
        if role == "assistant":
            # 联网搜索的调用记录需原样回传，上游据此把检索到的内容带入上下文
            if not content and not tool_calls:
                # 思考或搜索过程中停止的消息可能没有正文，空 assistant 消息发给上游会被拒绝
                continue
            message: dict = {"role": role, "content": content}
            if tool_calls:
                message["server_tool_calls"] = tool_calls
            messages.append(message)
        else:
            messages.append({"role": role, "content": content})
    return messages


async def _save_assistant_message(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    conversation_id: int,
    content: str,
    reasoning: str | None,
    model: str,
    finish_reason: str,
    tool_calls: list | None = None,
    annotations: list | None = None,
) -> dict | None:
    """保存助手消息并刷新会话活跃时间，返回序列化后的消息。"""
    async with session_factory() as session:
        message = Message(
            conversation_id=conversation_id,
            role="assistant",
            content=content,
            reasoning_content=reasoning or None,
            model=model,
            tool_calls=tool_calls or None,
            annotations=annotations or None,
            finish_reason=finish_reason,
        )
        session.add(message)
        await session.execute(
            update(Conversation)
            .where(Conversation.id == conversation_id)
            .values(updated_at=datetime.now())
        )
        await session.commit()
        await session.refresh(message)
        return MessageOut.model_validate(message).model_dump(mode="json")


async def _save_partial(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    conversation_id: int,
    content: str,
    reasoning: str | None,
    model: str,
    tool_calls: list | None = None,
    annotations: list | None = None,
) -> None:
    """出错或用户停止时，把已经生成的部分内容按 stopped 入库。"""
    try:
        await _save_assistant_message(
            session_factory,
            conversation_id=conversation_id,
            content=content,
            reasoning=reasoning,
            model=model,
            finish_reason="stopped",
            tool_calls=tool_calls,
            annotations=annotations,
        )
    except Exception as exc:  # 保存失败不影响向客户端发送 error 事件
        logger.exception("保存未完成的助手消息失败：%s", type(exc).__name__)


async def _apply_title(
    session_factory: async_sessionmaker[AsyncSession],
    conversation_id: int,
    title: str,
) -> str:
    """仅当会话标题仍为空时写入自动生成的标题，返回会话最新标题。"""
    async with session_factory() as session:
        await session.execute(
            update(Conversation)
            .where(Conversation.id == conversation_id, Conversation.title == "")
            .values(title=title)
        )
        await session.commit()
        result = await session.execute(
            select(Conversation.title).where(Conversation.id == conversation_id)
        )
        return result.scalar_one_or_none() or title


@router.post("/stream")
async def chat_stream(
    payload: ChatRequest,
    user: CurrentUser,
    db: DbSession,
    session_factory: SessionFactory,
) -> StreamingResponse:
    if payload.conversation_id is None:
        conversation = Conversation(user_id=user.id, title="")
        db.add(conversation)
        await db.flush()
        is_first_round = True
    else:
        conversation = await db.get(Conversation, payload.conversation_id)
        if conversation is None or conversation.user_id != user.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="会话不存在")
        count = await db.execute(
            select(func.count(Message.id)).where(Message.conversation_id == conversation.id)
        )
        is_first_round = count.scalar_one() == 0

    user_message = Message(conversation_id=conversation.id, role="user", content=payload.content)
    db.add(user_message)
    conversation.updated_at = datetime.now()
    await db.commit()
    await db.refresh(user_message)
    await db.refresh(conversation)

    # 以纯数据形式取出历史，流式阶段改用独立的数据库会话
    conversation_id = conversation.id
    conversation_title = conversation.title
    result = await db.execute(
        select(Message.role, Message.content, Message.tool_calls)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.id.asc())
    )
    history = [(role, content, tool_calls) for role, content, tool_calls in result.all()]
    upstream_messages = _to_upstream_messages(history)

    meta = {
        "conversation_id": conversation_id,
        "user_message": MessageOut.model_validate(user_message).model_dump(mode="json"),
        "model": payload.model,
        "deep_thinking": payload.deep_thinking,
        "web_search": payload.web_search,
    }

    settings = get_settings()
    api_key = settings.deepseek_api_key
    base_url = settings.deepseek_base_url
    timeout = settings.chat_timeout_seconds

    async def event_stream() -> AsyncIterator[str]:
        content_parts: list[str] = []
        reasoning_parts: list[str] = []
        tool_calls: list | None = None
        annotations: list | None = None
        finish_reason: str | None = None
        saved = False
        title = conversation_title

        def partial_texts() -> tuple[str, str | None]:
            return "".join(content_parts), "".join(reasoning_parts) or None

        yield _sse("meta", meta)
        try:
            try:
                async for delta in deepseek.stream_completion(
                    api_key=api_key,
                    base_url=base_url,
                    model=payload.model,
                    messages=upstream_messages,
                    timeout=timeout,
                    deep_thinking=payload.deep_thinking,
                    web_search=payload.web_search,
                ):
                    # 联网搜索的每一步：开始 / 完成（带来源或错误）
                    if delta.tool_event:
                        yield _sse("tool", delta.tool_event)
                    # 关闭深度思考时不转发也不保存思考内容
                    if delta.reasoning and payload.deep_thinking:
                        reasoning_parts.append(delta.reasoning)
                        yield _sse("reasoning_delta", {"delta": delta.reasoning})
                    if delta.content:
                        content_parts.append(delta.content)
                        yield _sse("content_delta", {"delta": delta.content})
                    if delta.server_tool_calls:
                        tool_calls = delta.server_tool_calls
                    if delta.annotations:
                        annotations = delta.annotations
                    if delta.finish_reason:
                        finish_reason = delta.finish_reason
            except UpstreamError as exc:
                content, reasoning = partial_texts()
                if content or reasoning:
                    await _save_partial(
                        session_factory,
                        conversation_id=conversation_id,
                        content=content,
                        reasoning=reasoning,
                        model=payload.model,
                        tool_calls=tool_calls,
                        annotations=annotations,
                    )
                saved = True
                yield _sse("error", {"code": "upstream_error", "message": str(exc)})
                return
            except Exception:
                logger.exception("转发对话流时出现未预期的错误")
                content, reasoning = partial_texts()
                if content or reasoning:
                    await _save_partial(
                        session_factory,
                        conversation_id=conversation_id,
                        content=content,
                        reasoning=reasoning,
                        model=payload.model,
                        tool_calls=tool_calls,
                        annotations=annotations,
                    )
                saved = True
                yield _sse("error", {"code": "upstream_error", "message": "模型服务出错，请稍后重试"})
                return

            content, reasoning = partial_texts()
            saved_finish = finish_reason if finish_reason in ("stop", "length") else "stop"
            message_data = await _save_assistant_message(
                session_factory,
                conversation_id=conversation_id,
                content=content,
                reasoning=reasoning,
                model=payload.model,
                finish_reason=saved_finish,
                tool_calls=tool_calls,
                annotations=annotations,
            )
            saved = True

            # 首轮对话成功结束后自动生成标题；用户已手动重命名（标题非空）时不覆盖
            if is_first_round and not conversation_title.strip():
                generated: str | None = None
                try:
                    generated = await deepseek.generate_title(
                        api_key=api_key,
                        base_url=base_url,
                        model=payload.model,
                        user_content=payload.content,
                    )
                except Exception:
                    logger.warning("生成标题失败，使用首条消息兜底")
                if not generated:
                    generated = payload.content.strip()[:30]
                if generated:
                    title = await _apply_title(session_factory, conversation_id, generated)
            if not title:
                title = conversation_title

            yield _sse("done", {"message": message_data, "title": title})
        finally:
            if not saved:
                # 客户端断开（停止生成）时立即关闭上游连接，并把已收到的内容入库
                content, reasoning = partial_texts()
                if content or reasoning:
                    with anyio.CancelScope(shield=True):
                        await _save_partial(
                            session_factory,
                            conversation_id=conversation_id,
                            content=content,
                            reasoning=reasoning,
                            model=payload.model,
                            tool_calls=tool_calls,
                            annotations=annotations,
                        )

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
