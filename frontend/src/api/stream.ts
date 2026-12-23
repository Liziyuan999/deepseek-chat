import type { ChatEvent, ChatRequest } from '../types'
import { ApiError, errorMessage, getToken } from './client'

/**
 * 把字节流按 UTF-8 解码成文本。多字节字符可能被切在两个分片之间，
 * 所以用 TextDecoder 的 stream 模式，由它保存不完整的字节。
 */
async function* decodeChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8')
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) yield decoder.decode(value, { stream: true })
    }
    const tail = decoder.decode()
    if (tail) yield tail
  } finally {
    reader.releaseLock()
  }
}

/** 按行切分文本流，保留不完整的最后一行等下一个分片。 */
async function* splitLines(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let buffer = ''
  for await (const chunk of chunks) {
    buffer += chunk
    let newline = buffer.indexOf('\n')
    while (newline !== -1) {
      let line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      yield line
      newline = buffer.indexOf('\n')
    }
  }
  if (buffer) yield buffer
}

/** 解析一条 SSE 事件。没有 data 字段（如 keep-alive 注释、空行）时返回 null。 */
export function parseEventBlock(block: string): { event: string; data: string } | null {
  let event = 'message'
  const dataLines: string[] = []
  for (const rawLine of block.split('\n')) {
    if (rawLine === '' || rawLine.startsWith(':')) continue
    const colon = rawLine.indexOf(':')
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon)
    // 冒号后的第一个空格按规范要去掉
    const value = colon === -1 ? '' : rawLine.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'data') dataLines.push(value)
  }
  if (dataLines.length === 0) return null
  return { event, data: dataLines.join('\n') }
}

/** 把一行行文本组装成完整的 SSE 事件块（以空行分隔）。 */
async function* sseBlocks(lines: AsyncIterable<string>): AsyncGenerator<{ event: string; data: string }> {
  let current: string[] = []
  for await (const line of lines) {
    if (line === '') {
      if (current.length > 0) {
        const parsed = parseEventBlock(current.join('\n'))
        if (parsed) yield parsed
        current = []
      }
      continue
    }
    current.push(line)
  }
  if (current.length > 0) {
    const parsed = parseEventBlock(current.join('\n'))
    if (parsed) yield parsed
  }
}

/**
 * 发起流式对话请求，逐个返回后端推送的事件。
 * 调用方中断 signal 时停止读取，已收到的事件保持有效。
 */
export async function* streamChat(
  payload: ChatRequest,
  signal: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const token = getToken()
  const response = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
    signal,
  })

  // 流开始前出错：后端返回普通 JSON 错误（如 401、404）
  if (!response.ok) {
    let detail: unknown = null
    try {
      detail = (await response.json()) as { detail?: unknown }
      detail = (detail as { detail?: unknown } | null)?.detail
    } catch {
      detail = null
    }
    throw new ApiError(response.status, errorMessage(response.status, detail))
  }
  if (!response.body) throw new ApiError(0, '浏览器不支持流式读取')

  for await (const block of sseBlocks(splitLines(decodeChunks(response.body)))) {
    let data: unknown = null
    try {
      data = JSON.parse(block.data)
    } catch {
      continue // 无法解析的数据块直接跳过
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue
    // 后端的 data 里不含 type，事件类型来自 SSE 的 event 字段
    const record = data as Record<string, unknown>
    const type = typeof record.type === 'string' ? record.type : block.event
    yield { ...record, type } as ChatEvent
  }
}
