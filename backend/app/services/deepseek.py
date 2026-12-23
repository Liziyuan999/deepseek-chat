"""DeepSeek OpenAI 兼容接口的调用封装：流式对话与标题生成。"""

import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass

import httpx

logger = logging.getLogger(__name__)

# 上游状态码对应的中文提示。不把上游原始响应返回给前端，避免泄露敏感信息。
_STATUS_MESSAGES = {
    400: "模型服务无法处理该请求，请检查输入内容后重试",
    401: "模型服务鉴权失败，请检查 API Key 配置",
    403: "模型服务鉴权失败，请检查 API Key 配置",
    404: "模型服务接口不存在，请检查接口地址配置",
    422: "请求参数不被模型服务接受",
    429: "请求过于频繁，请稍后重试",
    500: "模型服务内部错误，请稍后重试",
    502: "模型服务暂时不可用，请稍后重试",
    503: "模型服务暂时不可用，请稍后重试",
    504: "模型服务响应超时，请稍后重试",
}


class UpstreamError(Exception):
    """调用模型服务失败。message 是可以直接展示给用户的中文提示。"""


def status_message(status_code: int) -> str:
    return _STATUS_MESSAGES.get(status_code, f"模型服务出错（状态码 {status_code}），请稍后重试")


@dataclass
class StreamDelta:
    """从上游流式分片中解析出的一次增量。"""

    content: str | None = None
    reasoning: str | None = None
    finish_reason: str | None = None


def _endpoint(base_url: str) -> str:
    return f"{base_url.rstrip('/')}/chat/completions"


def _non_empty_str(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


async def stream_completion(
    *,
    api_key: str,
    base_url: str,
    model: str,
    messages: list[dict[str, str]],
    timeout: float,
    deep_thinking: bool = True,
) -> AsyncIterator[StreamDelta]:
    """请求 DeepSeek 流式补全，逐个产出思考与正文增量。"""
    if not api_key:
        raise UpstreamError("未配置 DeepSeek API Key")

    payload = {
        "model": model,
        "messages": messages,
        "stream": True,
        # DeepSeek 的深度思考开关：enabled 时返回 reasoning_content，disabled 时直接输出正文
        "thinking": {"type": "enabled" if deep_thinking else "disabled"},
    }
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    httpx_timeout = httpx.Timeout(timeout, connect=10.0)

    try:
        async with httpx.AsyncClient(timeout=httpx_timeout) as client:
            async with client.stream(
                "POST", _endpoint(base_url), headers=headers, json=payload
            ) as response:
                if response.status_code >= 400:
                    # 读完响应体以便连接正常关闭；内容只用于日志排查，不返回给前端
                    await response.aread()
                    logger.warning("DeepSeek 返回错误状态码 %s", response.status_code)
                    raise UpstreamError(status_message(response.status_code))

                async for raw_line in response.aiter_lines():
                    line = raw_line.rstrip("\r")
                    if not line or line.startswith(":"):
                        continue
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        logger.warning("无法解析 DeepSeek 分片：%.200s", data)
                        continue
                    if not isinstance(chunk, dict):
                        continue
                    choices = chunk.get("choices")
                    if not isinstance(choices, list):
                        # 例如只带 usage 的分片
                        continue
                    for choice in choices:
                        if not isinstance(choice, dict):
                            continue
                        delta = choice.get("delta")
                        if not isinstance(delta, dict):
                            delta = {}
                        content = _non_empty_str(delta.get("content"))
                        reasoning = _non_empty_str(delta.get("reasoning_content"))
                        finish_reason = _non_empty_str(choice.get("finish_reason"))
                        if content or reasoning or finish_reason:
                            yield StreamDelta(
                                content=content,
                                reasoning=reasoning,
                                finish_reason=finish_reason,
                            )
    except UpstreamError:
        raise
    except httpx.TimeoutException as exc:
        raise UpstreamError("模型服务响应超时，请稍后重试") from exc
    except httpx.HTTPError as exc:
        raise UpstreamError("无法连接模型服务，请稍后重试") from exc


def _clean_title(raw: str) -> str | None:
    """清理模型生成的标题：取第一行，去掉引号、书名号和“标题：”前缀。"""
    line = next((part.strip() for part in raw.splitlines() if part.strip()), "")
    if not line:
        return None
    line = line.lstrip("标题:：").strip()
    line = line.strip("\"'“”‘’《》<>「」『』")
    line = line.strip()
    if not line:
        return None
    return line[:100]


async def generate_title(
    *,
    api_key: str,
    base_url: str,
    model: str,
    user_content: str,
    timeout: float = 30.0,
) -> str | None:
    """让模型根据首条用户消息生成会话标题。任何失败都返回 None，由调用方兜底。"""
    if not api_key:
        return None
    payload = {
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": (
                    "请为下面这条用户消息生成一个简短的对话标题，不超过 15 个字。"
                    "只输出标题本身，不要引号、书名号或解释。\n\n"
                    f"{user_content}"
                ),
            }
        ],
        "stream": False,
    }
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=10.0)) as client:
            response = await client.post(_endpoint(base_url), headers=headers, json=payload)
            if response.status_code >= 400:
                logger.warning("生成标题失败，状态码 %s", response.status_code)
                return None
            body = response.json()
        content = body["choices"][0]["message"]["content"]
        if not isinstance(content, str):
            return None
        return _clean_title(content)
    except Exception as exc:  # 标题生成失败不影响主流程
        logger.warning("生成标题异常：%s", type(exc).__name__)
        return None
