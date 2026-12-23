import { describe, expect, it } from 'vitest'
import { DEFAULT_MODEL, MODEL_OPTIONS, modelLabel } from './models'

describe('models', () => {
  it('默认使用 Flash，并提供 Flash 与 V4 Pro 两个选项', () => {
    expect(DEFAULT_MODEL).toBe('deepseek-flash')
    expect(MODEL_OPTIONS.map((option) => option.id)).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
  })

  it('把模型 ID 转成展示名', () => {
    expect(modelLabel('deepseek-flash')).toBe('DeepSeek V4 Flash')
    expect(modelLabel('deepseek-v4-pro')).toBe('DeepSeek V4 Pro')
    expect(modelLabel('unknown-model')).toBe('unknown-model')
    expect(modelLabel(null)).toBe('')
  })
})
