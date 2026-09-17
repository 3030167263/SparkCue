import { describe, expect, it } from 'vitest'
import {
  GROUNDING_DIMENSIONS,
  SYSTEM_DEFAULT_TEMPLATE_REVISION,
  createDefaultGroundingPrompts
} from '../src/shared/prompts/defaultGroundingPrompts'
import type { GroundingLevel } from '../src/shared/types'

const levels = Array.from({ length: 10 }, (_, index) => (index + 1) as GroundingLevel)
const headings = ['# 回答原则', '## 资料使用', '## 信息边界', '## 通用知识', '## 推演程度', '## 示例规则', '## 输出要求']

describe('0.5.5 default grounding prompts', () => {
  it('contains ten unique, complete and versioned prompt contracts', () => {
    const prompts = createDefaultGroundingPrompts()
    expect(Object.keys(prompts)).toHaveLength(10)
    expect(new Set(levels.map((level) => prompts[level].name)).size).toBe(10)
    expect(new Set(levels.map((level) => prompts[level].prompt)).size).toBe(10)

    for (const level of levels) {
      expect(prompts[level]).toMatchObject({
        level,
        origin: 'system-default',
        templateRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION
      })
      for (const heading of headings) expect(prompts[level].prompt).toContain(heading)
      expect(prompts[level].prompt).toContain('不得把模型生成、推测、通用知识或假设内容包装成候选人的真实经历')
    }
  })

  it('uses the locked continuous behavior gradient', () => {
    for (const [index, level] of levels.entries()) {
      expect(createDefaultGroundingPrompts()[level].dimensions).toEqual(GROUNDING_DIMENSIONS[level])
      if (index === 0) continue
      const previous = GROUNDING_DIMENSIONS[levels[index - 1]]
      const current = GROUNDING_DIMENSIONS[level]
      expect(current.materialPriority).toBeLessThan(previous.materialPriority)
      expect(current.externalKnowledgeUsage).toBeGreaterThan(previous.externalKnowledgeUsage)
      expect(current.inferenceLevel).toBeGreaterThan(previous.inferenceLevel)
      expect(current.answerExpansion).toBeGreaterThan(previous.answerExpansion)
      expect(current.expressionFreedom).toBeGreaterThan(previous.expressionFreedom)
    }
  })

  it('keeps strict levels closed and open levels explicitly hypothetical', () => {
    const prompts = createDefaultGroundingPrompts()
    expect(prompts[1].prompt).toContain('不得使用通用行业知识替代用户作答')
    expect(prompts[1].prompt).toContain('不提供假设性个人示例')
    expect(prompts[2].prompt).toContain('不增加新的经历、职责、项目细节、数据或结果')
    expect(prompts[7].prompt).toContain('【假设场景】')
    expect(prompts[8].prompt).toContain('深度推演')
    expect(prompts[9].prompt).toContain('多个通用案例')
    expect(prompts[10].prompt).toContain('开放度只扩大思路，不扩大个人事实')
  })

  it('returns independent copies so a user draft cannot mutate the system catalog', () => {
    const first = createDefaultGroundingPrompts()
    first[5].prompt = '被修改'
    first[5].dimensions.materialPriority = 0

    const second = createDefaultGroundingPrompts()
    expect(second[5].prompt).not.toBe('被修改')
    expect(second[5].dimensions.materialPriority).toBe(65)
  })
})
