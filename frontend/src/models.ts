import type { ModelId } from './types'

export const DEFAULT_MODEL: ModelId = 'deepseek-flash'

/** 模型选择器与消息下方标注使用的展示名。 */
export const MODEL_OPTIONS: { id: ModelId; label: string; description: string }[] = [
  { id: 'deepseek-flash', label: 'DeepSeek V4 Flash', description: '响应更快，适合日常对话' },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', description: '能力更强，适合复杂任务' },
]

export function modelLabel(model: string | null | undefined): string {
  if (!model) return ''
  return MODEL_OPTIONS.find((option) => option.id === model)?.label ?? model
}
