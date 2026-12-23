"""Pydantic 模型：接口的请求体与响应体。"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models import Conversation, Message, User

ModelId = Literal["deepseek-flash", "deepseek-v4-pro"]


def _normalize_username(value: str) -> str:
    return value.strip()


def _validate_password_bytes(value: str) -> str:
    # bcrypt 只处理前 72 字节，超过会直接报错，这里提前拦住并给出明确提示
    if len(value.encode("utf-8")) > 72:
        raise ValueError("密码过长，最多 72 字节")
    return value


class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=32, description="用户名，3–32 个字符")
    password: str = Field(min_length=6, max_length=72, description="密码，6–72 个字符")

    @field_validator("username")
    @classmethod
    def clean_username(cls, value: str) -> str:
        value = _normalize_username(value)
        if not (3 <= len(value) <= 32):
            raise ValueError("用户名长度需为 3–32 个字符")
        return value

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str) -> str:
        return _validate_password_bytes(value)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=72)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ConversationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    created_at: datetime
    updated_at: datetime


class ConversationCreate(BaseModel):
    title: str = Field(default="", max_length=100)


class ConversationRename(BaseModel):
    title: str = Field(min_length=1, max_length=100)

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("标题不能为空")
        return value


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    role: str
    content: str
    reasoning_content: str | None = None
    model: str | None = None
    tool_calls: list | None = None
    annotations: list | None = None
    finish_reason: str | None = None
    created_at: datetime


class ChatRequest(BaseModel):
    conversation_id: int | None = Field(default=None, gt=0)
    content: str = Field(min_length=1, max_length=8000)
    model: ModelId = "deepseek-flash"
    deep_thinking: bool = True
    web_search: bool = False

    @field_validator("content")
    @classmethod
    def strip_content(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("消息内容不能为空")
        return value


class ChatDoneData(BaseModel):
    message: MessageOut
    title: str


class ChatErrorData(BaseModel):
    code: str
    message: str
