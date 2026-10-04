import { describe, expect, it, vi } from 'vitest'
import { parseModelCapabilityCandidate, verifyCapabilityBlockWithRetry } from '../src/main/services/capabilityExtraction'
import { ModelRequestTimeoutError } from '../src/main/services/modelRequestErrors'
import type { CapabilityCard } from '../src/shared/types'

const quote = '访谈 26 名一线客服，将高频问题拆成 42 个意图。'
const card: CapabilityCard = {
  id: 'card-test', projectId: 'project', projectSnapshotId: 'snapshot', name: '客户服务智能体', status: 'pending',
  confirmedRoles: [], pendingRoles: [], confirmedActions: [], confirmedResults: [], confirmedMetrics: [], toolsAndMethods: [], unknowns: [],
  capabilityDirections: ['用户研究'], questionTypes: ['项目介绍'], completeness: 20, extractionSource: 'local-rules', extractionWarnings: [],
  sourceAnchors: [{ documentId: 'resume', documentRootId: 'resume', documentName: '简历', documentVersion: 1, contentHash: 'hash', range: { start: 10, end: 10 + quote.length }, quote }],
  createdAt: 1, updatedAt: 1
}

function validPayload(): string {
  return JSON.stringify({
    name: '客户服务智能体', roles: [],
    actions: [{ text: '访谈 26 名一线客服', quote }], results: [], metrics: [{ text: '26 名', quote }], tools: [], unknowns: [],
    capabilityDirections: ['用户研究'], questionTypes: ['项目介绍']
  })
}

describe('capability model candidate validation', () => {
  it.each(['unknowns', 'capabilityDirections', 'questionTypes'])('rejects object-valued %s labels before they reach the UI', (field) => {
    const payload = JSON.parse(validPayload())
    payload[field] = [{ text: '用户研究', quote }]
    expect(() => parseModelCapabilityCandidate(JSON.stringify(payload), quote)).toThrow('字符串数组')
  })

  it('rejects null roots and empty fact/quote values instead of accepting vacuous source matches', () => {
    expect(() => parseModelCapabilityCandidate('null', quote)).toThrow('固定字段')
    const payload = JSON.parse(validPayload())
    payload.actions = [{ text: '', quote: '' }]
    expect(() => parseModelCapabilityCandidate(JSON.stringify(payload), quote)).toThrow('无法定位')
  })

  it('repairs or discards malformed label objects without passing them to a rendered card', async () => {
    const payload = JSON.parse(validPayload())
    payload.unknowns = [{ text: '缺少结果', quote }]
    payload.capabilityDirections = [{ text: '用户研究', quote }, '数据分析', ' ']
    payload.questionTypes = [null, '项目介绍']
    const result = await verifyCapabilityBlockWithRetry(card, vi.fn().mockResolvedValue(JSON.stringify(payload)))
    expect(result.attempts).toBe(2)
    expect(result.candidate?.unknowns).toEqual([])
    expect(result.candidate?.capabilityDirections).toEqual(['数据分析'])
    expect(result.candidate?.questionTypes).toEqual(['项目介绍'])
    expect(result.candidate?.actions[0].quote).toBe(quote)
    expect(result.warning).toContain('已丢弃')
  })
  it('accepts only fixed-shape fields whose value and quote both exist in the source block', () => {
    expect(parseModelCapabilityCandidate(validPayload(), quote).actions[0].text).toBe('访谈 26 名一线客服')
    expect(() => parseModelCapabilityCandidate(JSON.stringify({
      name: '客户服务智能体', roles: [], actions: [{ text: '管理 100 人', quote }], results: [], metrics: [], tools: [], unknowns: [], capabilityDirections: [], questionTypes: []
    }), quote)).toThrow('无法定位')
  })

  it('retries malformed JSON once with a repair instruction and then succeeds', async () => {
    const invoke = vi.fn().mockResolvedValueOnce('{bad json').mockResolvedValueOnce(validPayload())
    const result = await verifyCapabilityBlockWithRetry(card, invoke)
    expect(result.attempts).toBe(2)
    expect(result.candidate?.metrics[0].text).toBe('26 名')
    expect(invoke.mock.calls[1][0]).toContain('上一次响应格式无效')
  })

  it('returns a recoverable warning after two invalid responses without creating facts', async () => {
    const invoke = vi.fn().mockResolvedValue('not-json')
    const result = await verifyCapabilityBlockWithRetry(card, invoke)
    expect(result.attempts).toBe(2)
    expect(result.candidate).toBeUndefined()
    expect(result.warning).toContain('已保留本地规则候选，可稍后重试')
  })

  it('does not repeat a timed-out model request', async () => {
    const invoke = vi.fn().mockRejectedValue(new ModelRequestTimeoutError('能力卡片模型验证超过 90 秒'))
    const result = await verifyCapabilityBlockWithRetry(card, invoke)
    expect(result.attempts).toBe(1)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(result.warning).toContain('超过 90 秒')
  })

  it('drops invalid personal facts after repair while retaining exact source quotes', async () => {
    const mixed = JSON.stringify({
      name: '客户服务智能体',
      roles: [{ text: '管理 100 人', quote }],
      actions: [{ text: '访谈 26 名一线客服', quote }],
      results: [], metrics: [], tools: [], unknowns: [], capabilityDirections: ['用户研究'], questionTypes: ['项目介绍']
    })
    const invoke = vi.fn().mockResolvedValue(mixed)
    const result = await verifyCapabilityBlockWithRetry(card, invoke)
    expect(result.attempts).toBe(2)
    expect(result.candidate?.roles).toHaveLength(0)
    expect(result.candidate?.actions[0].text).toBe('访谈 26 名一线客服')
    expect(result.warning).toContain('已丢弃')
  })
})
