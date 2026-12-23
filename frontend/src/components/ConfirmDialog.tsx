import { useEffect, useRef, type ReactNode } from 'react'
import './ConfirmDialog.css'

interface ConfirmDialogProps {
  title: string
  description: string
  confirmLabel?: string
  /** 正在执行删除时禁用按钮 */
  pending?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** 二次确认对话框。按 Esc 或点击遮罩取消。 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel = '删除',
  pending = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelButtonRef.current?.focus()
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !pending) onCancel()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onCancel, pending])

  return (
    <div
      className="confirm-backdrop"
      onClick={() => {
        if (!pending) onCancel()
      }}
    >
      <div
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-description"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-description">{description}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" ref={cancelButtonRef} disabled={pending} onClick={onCancel}>
            取消
          </button>
          <button type="button" className="confirm-ok" disabled={pending} onClick={onConfirm}>
            {pending ? '删除中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 页面顶部滑出的提示条，用来显示操作失败的错误。 */
export function Toast({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, 4000)
    return () => window.clearTimeout(timer)
  }, [onClose])

  return (
    <div className="toast" role="status">
      <span>{children}</span>
      <button type="button" className="toast-close" aria-label="关闭提示" onClick={onClose}>
        ×
      </button>
    </div>
  )
}
