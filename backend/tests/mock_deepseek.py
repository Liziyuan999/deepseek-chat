"""测试用的模拟 DeepSeek 上游服务：在本机端口上模拟流式与非流式接口。"""

import asyncio
import json
import socket
import threading
import time
from dataclasses import dataclass, field
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse


@dataclass
class MockDeepSeekState:
    """可调整的模拟行为，测试中直接修改字段。"""

    chunks: list[dict[str, Any]] = field(default_factory=list)
    stream_status: int = 200
    stream_delay: float = 0.0
    title_content: str = "模拟生成的标题"
    title_status: int = 200
    # 记录收到的请求体，用来断言后端发给上游的内容
    stream_requests: list[dict[str, Any]] = field(default_factory=list)
    title_requests: list[dict[str, Any]] = field(default_factory=list)


def _chunk(
    *,
    content: str | None = None,
    reasoning: str | None = None,
    finish_reason: str | None = None,
) -> dict[str, Any]:
    delta: dict[str, Any] = {}
    if reasoning is not None:
        delta["reasoning_content"] = reasoning
    if content is not None:
        delta["content"] = content
    return {"choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}]}


def content_chunks(*parts: str) -> list[dict[str, Any]]:
    """构造一串正常输出的流式分片，最后附带 finish_reason=stop。"""
    chunks = [_chunk(content=part) for part in parts]
    chunks.append(_chunk(finish_reason="stop"))
    return chunks


def reasoning_chunks(reasoning: tuple[str, ...], content: tuple[str, ...]) -> list[dict[str, Any]]:
    chunks = [_chunk(reasoning=part) for part in reasoning]
    chunks += [_chunk(content=part) for part in content]
    chunks.append(_chunk(finish_reason="stop"))
    return chunks


def create_mock_app(state: MockDeepSeekState) -> FastAPI:
    app = FastAPI()

    @app.post("/chat/completions")
    async def completions(request: Request) -> Any:
        body = await request.json()
        if not body.get("stream"):
            state.title_requests.append(body)
            if state.title_status >= 400:
                return JSONResponse(status_code=state.title_status, content={"error": {"message": "title failed"}})
            return {"choices": [{"message": {"role": "assistant", "content": state.title_content}}]}

        state.stream_requests.append(body)
        if state.stream_status >= 400:
            return JSONResponse(status_code=state.stream_status, content={"error": {"message": "secret upstream details"}})

        async def generate():
            for chunk in state.chunks:
                if state.stream_delay:
                    await asyncio.sleep(state.stream_delay)
                yield f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"

        return StreamingResponse(generate(), media_type="text/event-stream")

    return app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class MockDeepSeekServer:
    def __init__(self) -> None:
        self.state = MockDeepSeekState()
        self.port = _free_port()
        self._config = uvicorn.Config(
            create_mock_app(self.state),
            host="127.0.0.1",
            port=self.port,
            log_level="error",
        )
        self._server = uvicorn.Server(self._config)
        self._thread = threading.Thread(target=self._server.run, daemon=True)

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def start(self) -> None:
        self._thread.start()
        deadline = time.time() + 5
        while not self._server.started:
            if time.time() > deadline or not self._thread.is_alive():
                raise RuntimeError("模拟 DeepSeek 服务启动失败")
            time.sleep(0.02)

    def stop(self) -> None:
        self._server.should_exit = True
        self._thread.join(timeout=5)
