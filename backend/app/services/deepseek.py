"""DeepSeek OpenAI 兼容接口的调用封装：流式对话与标题生成。"""

import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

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
    # 联网搜索过程中的一次工具动作（started / completed），字段与 SSE 的 tool 事件一致
    tool_event: dict[str, Any] | None = None
    # 以下两项只在带 finish_reason 的最后一个分片中给出
    server_tool_calls: list[dict[str, Any]] | None = None
    annotations: list[dict[str, Any]] | None = None


WEB_SEARCH_TOOLS = [
    {"type": "deepseek_web_search"},
    {"type": "deepseek_read_url"},
]


def _endpoint(base_url: str) -> str:
    return f"{base_url.rstrip('/')}/chat/completions"


def _non_empty_str(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


def normalize_annotations(raw: object) -> list[dict[str, Any]] | None:
    """把上游的引用位置统一成 [{url, title, start_index, end_index}]。

    上游格式为 {"type": "url_citation", "url_citation": {...}}，也兼容平铺写法。
    """
    if not isinstance(raw, list):
        return None
    result: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        body = item.get("url_citation") if isinstance(item.get("url_citation"), dict) else item
        url = body.get("url")
        start = body.get("start_index")
        end = body.get("end_index")
        if not isinstance(url, str) or not url:
            continue
        if not isinstance(start, int) or not isinstance(end, int):
            continue
        title = body.get("title")
        result.append(
            {
                "url": url,
                "title": title if isinstance(title, str) and title else url,
                "start_index": start,
                "end_index": end,
            }
        )
    return result or None


def _tool_event_from_call(
    event_type: str,
    step: object,
    call: object,
    previous: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """把上游的 call_started / call_completed 转成 SSE tool 事件的数据。"""
    if not isinstance(call, dict):
        return None
    action = call.get("action")
    if not isinstance(action, dict):
        action = previous.get("action") if previous else None
    if not isinstance(action, dict):
        return None
    data: dict[str, Any] = {
        "step": step if isinstance(step, int) else 0,
        "status": "started" if event_type == "call_started" else "completed",
        "action": action,
    }
    for key in ("sources", "page", "error"):
        if call.get(key):
            data[key] = call[key]
    return data


async def stream_completion(
    *,
    api_key: str,
    base_url: str,
    model: str,
    messages: list[dict[str, Any]],
    timeout: float,
    deep_thinking: bool = True,
    web_search: bool = False,
) -> AsyncIterator[StreamDelta]:
    """请求 DeepSeek 流式补全，逐个产出思考、正文与联网搜索增量。"""
    if not api_key:
        raise UpstreamError("未配置 DeepSeek API Key")

    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "stream": True,
        # DeepSeek 的深度思考开关：enabled 时返回 reasoning_content，disabled 时直接输出正文
        "thinking": {"type": "enabled" if deep_thinking else "disabled"},
    }
    if web_search:
        # 开启联网搜索：由服务端执行搜索与网页阅读，模型据此作答并给出引用
        payload["tools"] = WEB_SEARCH_TOOLS
    started_calls: dict[tuple[int, int], dict[str, Any]] = {}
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

                        # 联网搜索进度：choice 上与 delta 并列的 server_tool_event 字段
                        tool_event: dict[str, Any] | None = None
                        event = choice.get("server_tool_event")
                        if isinstance(event, dict):
                            event_type = event.get("type")
                            call = event.get("call")
                            step = event.get("step")
                            if event_type in ("call_started", "call_completed") and isinstance(call, dict):
                                step_no = step if isinstance(step, int) else 0
                                call_no = call.get("index") if isinstance(call.get("index"), int) else 0
                                key = (step_no, call_no)
                                if event_type == "call_started":
                                    tool_event = _tool_event_from_call("call_started", step, call)
                                    if tool_event:
                                        started_calls[key] = tool_event
                                else:
                                    tool_event = _tool_event_from_call(
                                        "call_completed", step, call, started_calls.get(key)
                                    )

                        # 完整的工具调用记录与引用只在最后一个分片中给出
                        server_tool_calls = delta.get("server_tool_calls")
                        if not isinstance(server_tool_calls, list):
                            server_tool_calls = None
                        annotations = normalize_annotations(delta.get("annotations"))

                        if (
                            content
                            or reasoning
                            or finish_reason
                            or tool_event
                            or server_tool_calls
                            or annotations
                        ):
                            yield StreamDelta(
                                content=content,
                                reasoning=reasoning,
                                finish_reason=finish_reason,
                                tool_event=tool_event,
                                server_tool_calls=server_tool_calls,
                                annotations=annotations,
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
