import hljs from 'highlight.js/lib/common'
import 'highlight.js/styles/github.css'
import { Children, isValidElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Annotation } from '../types'
import './Markdown.css'

const ALLOWED_URL = /^(https?:\/\/|mailto:)/i

/** 引用角标的占位标记（私有区字符，不会出现在正常正文里）。 */
const MARKER_START = '\uE000'
const MARKER_END = '\uE001'
const MARKER_RE = new RegExp(`${MARKER_START}(\\d+)${MARKER_END}`, 'g')

interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  data?: Record<string, unknown>
}

/** 在引用结束位置插入占位标记，位置按 Unicode 码点计算。 */
function withCitationMarkers(content: string, annotations: Annotation[]): string {
  const points = Array.from(content)
  const byEnd = new Map<number, number[]>()
  annotations.forEach((annotation, index) => {
    if (!safeUrl(annotation.url)) return
    const end = Math.max(0, Math.min(points.length, annotation.end_index))
    const list = byEnd.get(end) ?? []
    list.push(index)
    byEnd.set(end, list)
  })
  if (byEnd.size === 0) return content
  let result = ''
  for (let position = 0; position <= points.length; position++) {
    for (const index of byEnd.get(position) ?? []) {
      result += `${MARKER_START}${index}${MARKER_END}`
    }
    if (position < points.length) result += points[position]
  }
  return result
}

function citationNode(annotation: Annotation, number: number, url: string): MdNode {
  return {
    type: 'citation',
    data: {
      hName: 'sup',
      hProperties: { className: ['md-cite'] },
      hChildren: [
        {
          type: 'element',
          tagName: 'a',
          properties: {
            href: url,
            title: `${annotation.title} — ${url}`,
            target: '_blank',
            rel: ['noopener', 'noreferrer'],
            className: ['md-cite-link'],
          },
          children: [{ type: 'text', value: `[${number}]` }],
        },
      ],
    },
    children: [],
  }
}

function replaceMarkers(node: MdNode, annotations: Annotation[]): MdNode {
  if (!node.children) return node
  const next: MdNode[] = []
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string' && child.value.includes(MARKER_START)) {
      const parts = child.value.split(MARKER_RE)
      parts.forEach((part, partIndex) => {
        if (partIndex % 2 === 0) {
          if (part) next.push({ type: 'text', value: part })
          return
        }
        const index = Number(part)
        const annotation = annotations[index]
        const url = annotation ? safeUrl(annotation.url) : null
        if (annotation && url) next.push(citationNode(annotation, index + 1, url))
      })
    } else {
      next.push(replaceMarkers(child, annotations))
    }
  }
  return { ...node, children: next }
}

/** remark 插件：把占位标记替换成 <sup> 引用角标，悬停显示来源标题与链接。 */
function remarkCitations(annotations: Annotation[]) {
  // unified 会把插件作为 attacher 调用（不带参数），返回真正的转换函数
  return function apply() {
    // mdast 节点在插件执行期间是冻结的，返回一棵替换后的新树
    return (tree: MdNode) => replaceMarkers(tree, annotations)
  }
}

/** 只允许 http、https、mailto 链接；其余（如 javascript:）一律丢弃。 */
function safeUrl(url: string): string | null {
  const trimmed = url.trim()
  return ALLOWED_URL.test(trimmed) ? trimmed : null
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 从 React 节点中取出纯文本，用于复制代码。 */
function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return ''
}

function CodeBlock({ code, language }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const html = useMemo(() => {
    if (language && hljs.getLanguage(language)) {
      try {
        return hljs.highlight(code, { language, ignoreIllegals: true }).value
      } catch {
        // 高亮失败时退回转义后的纯文本
      }
    }
    return escapeHtml(code)
  }, [code, language])

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // 剪贴板不可用时不做提示
    }
  }

  return (
    <div className="md-code">
      <div className="md-code-head">
        <span className="md-code-lang">{language || 'text'}</span>
        <button type="button" className="md-code-copy" onClick={() => void copy()}>
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre>
        <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  )
}

const components: Components = {
  // 代码块整体替换成自带标题栏和复制按钮的组件
  pre({ children }) {
    const codeElement = Children.toArray(children).find(isValidElement) as
      | { props?: { className?: string; children?: ReactNode } }
      | undefined
    const className = codeElement?.props?.className ?? ''
    const language = /language-([\w+#.-]+)/.exec(className)?.[1]
    const code = nodeText(codeElement?.props?.children).replace(/\n$/, '')
    return <CodeBlock code={code} language={language} />
  },
  a({ href, children, ...rest }) {
    const target = href && /^https?:\/\//i.test(href) ? '_blank' : undefined
    return (
      <a href={href} target={target} rel={target ? 'noopener noreferrer' : undefined} {...rest}>
        {children}
      </a>
    )
  },
}

interface MarkdownProps {
  content: string
  /** 回答中的引用位置；有引用时在对应句子末尾显示来源角标 */
  annotations?: Annotation[] | null
}

/** Markdown 渲染：支持 GFM 表格、任务列表、删除线、自动链接与代码高亮；禁用原始 HTML。 */
export const Markdown = memo(function Markdown({ content, annotations }: MarkdownProps) {
  const validAnnotations = useMemo(
    () => (annotations ?? []).filter((item) => safeUrl(item.url)),
    [annotations],
  )
  const rendered = useMemo(
    () => (validAnnotations.length > 0 ? withCitationMarkers(content, validAnnotations) : content),
    [content, validAnnotations],
  )
  const plugins = useMemo(
    () => (validAnnotations.length > 0 ? [remarkGfm, remarkCitations(validAnnotations)] : [remarkGfm]),
    [validAnnotations],
  )
  return (
    <ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={safeUrl}>
      {rendered}
    </ReactMarkdown>
  )
})
