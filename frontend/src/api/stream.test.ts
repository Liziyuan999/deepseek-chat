import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseEventBlock, streamChat } from './stream'

const PAYLOAD = {
  conversation_id: null,
  content: '你好',
  model: 'deepseek-flash' as const,
  deep_thinking: true,
  web_search: false,
}

/** 用一段段原始字节构造 fetch 的响应，用来模拟网络分片。 */
function mockFetch(chunks: Uint8Array[], init?: { ok?: boolean; status?: number; body?: unknown }) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
  const ok = init?.ok ?? true
  const status = init?.status ?? 200
  return vi.fn(async () => ({
    ok,
    status,
    body: ok ? stream : null,
    json: async () => init?.body,
  })) as unknown as typeof fetch
}

function bytes(...parts: string[]): Uint8Array[] {
  return parts.map((part) => new TextEncoder().encode(part))
}

async function collect(): Promise<unknown[]> {
  const events: unknown[] = []
  for await (const event of streamChat(PAYLOAD, new AbortController().signal)) events.push(event)
  return events
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('parseEventBlock', () => {
  it('读取 event 与 data 两行', () => {
    expect(parseEventBlock('event: content_delta\ndata: {"delta":"你好"}')).toEqual({
      event: 'content_delta',
      data: '{"delta":"你好"}',
    })
  })

  it('省略 event 时默认为 message', () => {
    expect(parseEventBlock('data: {"a":1}')?.event).toBe('message')
  })

  it('忽略 keep-alive 注释和空行', () => {
    expect(parseEventBlock(': keep-alive\n\n')).toBeNull()
  })

  it('去掉 data 冒号后的一个空格，其余空格保留', () => {
    expect(parseEventBlock('data:  两个空格')?.data).toBe(' 两个空格')
  })

  it('多个 data 行用换行拼接', () => {
    expect(parseEventBlock('data: 第一行\ndata: 第二行')?.data).toBe('第一行\n第二行')
  })

  it('没有 data 字段时返回 null', () => {
    expect(parseEventBlock('event: ping')).toBeNull()
  })
})

describe('streamChat', () => {
  it('按顺序返回每个事件', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(
        bytes(
          'event: meta\ndata: {"type":"meta","conversation_id":9}\n\n',
          'event: content_delta\ndata: {"type":"content_delta","delta":"你好"}\n\n',
          'event: done\ndata: {"type":"done","message":{"id":18},"title":"问候"}\n\n',
        ),
      ),
    )
    expect(await collect()).toEqual([
      { type: 'meta', conversation_id: 9 },
      { type: 'content_delta', delta: '你好' },
      { type: 'done', message: { id: 18 }, title: '问候' },
    ])
  })

  it('data 中没有 type 时使用 SSE 的 event 字段', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(bytes('event: content_delta\ndata: {"delta":"你好"}\n\n')),
    )
    expect(await collect()).toEqual([{ type: 'content_delta', delta: '你好' }])
  })

  it('事件被切在不同分片时仍能正确拼回', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(
        bytes('event: content_de', 'lta\ndata: {"type":"content_', 'delta","delta":"你好"}\n\n'),
      ),
    )
    expect(await collect()).toEqual([{ type: 'content_delta', delta: '你好' }])
  })

  it('一个中文字符的字节被切在两个分片之间时不会乱码', async () => {
    const whole = new TextEncoder().encode('data: {"type":"content_delta","delta":"你好"}\n\n')
    // “你” 的 UTF-8 编码是 e4 bd a0，从它中间切开
    const cut = whole.findIndex((_, index) => index > 0 && whole[index] === 0xbd && whole[index - 1] === 0xe4)
    expect(cut).toBeGreaterThan(0)
    vi.stubGlobal('fetch', mockFetch([whole.slice(0, cut), whole.slice(cut)]))
    expect(await collect()).toEqual([{ type: 'content_delta', delta: '你好' }])
  })

  it('跳过无法解析的数据块，继续处理后续事件', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(
        bytes(
          'data: 这不是 JSON\n\n',
          'event: content_delta\ndata: {"type":"content_delta","delta":"正常"}\n\n',
        ),
      ),
    )
    expect(await collect()).toEqual([{ type: 'content_delta', delta: '正常' }])
  })

  it('忽略上游的 keep-alive 注释', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(bytes(': keep-alive\n\n', 'event: done\ndata: {"type":"done"}\n\n')),
    )
    expect(await collect()).toEqual([{ type: 'done' }])
  })

  it('请求头带上登录令牌', async () => {
    localStorage.setItem('deepseek_chat_token', 'token-123')
    const fetchMock = mockFetch(bytes(''))
    vi.stubGlobal('fetch', fetchMock)
    await collect()
    const [, init] = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [
      string,
      RequestInit,
    ]
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer token-123')
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('流开始前出错时抛出带状态码的错误', async () => {
    vi.stubGlobal('fetch', mockFetch([], { ok: false, status: 404, body: { detail: '会话不存在' } }))
    await expect(collect()).rejects.toMatchObject({ status: 404, message: '会话不存在' })
  })
})
