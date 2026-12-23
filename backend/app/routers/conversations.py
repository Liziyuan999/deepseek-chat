"""会话管理接口：列表、新建、重命名、删除、历史消息。"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.deps import CurrentUser
from app.models import Conversation, Message, User
from app.schemas import ConversationCreate, ConversationOut, ConversationRename, MessageOut

router = APIRouter(prefix="/api/conversations", tags=["conversations"])

DbSession = Annotated[AsyncSession, Depends(get_db)]


async def _get_own_conversation(
    conversation_id: int, user: User, db: AsyncSession
) -> Conversation:
    """取出属于当前用户的会话。不存在或不属于当前用户时返回 404。"""
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None or conversation.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="会话不存在")
    return conversation


@router.get("", response_model=list[ConversationOut])
async def list_conversations(user: CurrentUser, db: DbSession) -> list[Conversation]:
    result = await db.execute(
        select(Conversation)
        .where(Conversation.user_id == user.id)
        .order_by(Conversation.updated_at.desc(), Conversation.id.desc())
    )
    return list(result.scalars().all())


@router.post("", response_model=ConversationOut, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    payload: ConversationCreate, user: CurrentUser, db: DbSession
) -> Conversation:
    conversation = Conversation(user_id=user.id, title=payload.title.strip())
    db.add(conversation)
    await db.commit()
    await db.refresh(conversation)
    return conversation


@router.patch("/{conversation_id}", response_model=ConversationOut)
async def rename_conversation(
    conversation_id: int, payload: ConversationRename, user: CurrentUser, db: DbSession
) -> Conversation:
    conversation = await _get_own_conversation(conversation_id, user, db)
    conversation.title = payload.title
    await db.commit()
    await db.refresh(conversation)
    return conversation


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(conversation_id: int, user: CurrentUser, db: DbSession) -> None:
    conversation = await _get_own_conversation(conversation_id, user, db)
    await db.delete(conversation)
    await db.commit()


@router.get("/{conversation_id}/messages", response_model=list[MessageOut])
async def list_messages(
    conversation_id: int, user: CurrentUser, db: DbSession
) -> list[Message]:
    conversation = await _get_own_conversation(conversation_id, user, db)
    # 先确保会话属于当前用户，再查询它的消息
    result = await db.execute(
        select(Message)
        .where(Message.conversation_id == conversation.id)
        .order_by(Message.id.asc())
    )
    return list(result.scalars().all())
