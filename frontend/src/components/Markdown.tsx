import hljs from 'highlight.js/lib/common'
import 'highlight.js/styles/github.css'
import { Children, isValidElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import './Markdown.css'

const ALLOWED_URL = /^(https?:\/\/|mailto:)/i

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

/** Markdown 渲染：支持 GFM 表格、任务列表、删除线、自动链接与代码高亮；禁用原始 HTML。 */
export const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} urlTransform={safeUrl}>
      {content}
    </ReactMarkdown>
  )
})
