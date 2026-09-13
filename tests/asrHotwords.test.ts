import { describe, expect, it } from 'vitest'
import { buildAsrHotwordList, serializeAsrHotwords } from '../src/shared/asrHotwords'

describe('local ASR hotwords', () => {
  it('keeps bound names, organizations and technical terms while removing generic section labels', () => {
    const terms = buildAsrHotwordList({
      engine: 'local-structured-v1', sourceFingerprint: 'test', readyAt: 1,
      candidateName: '陈昌强', candidateFacts: [], resumeHighlights: [],
      resumeSkills: ['RAG、Prompt/Badcase、DeepSeek'],
      resumeProjects: ['NowClaw 智能体共创计划'],
      jobCompany: '验收科技', jobTitle: 'AI 产品经理',
      jobKeywords: ['LLM、跨团队协作、产品经理'], pendingItems: [], notes: []
    })
    expect(terms).toEqual(expect.arrayContaining(['陈昌强', '验收科技', 'NowClaw 智能体共创计划', 'RAG', 'Prompt', 'Badcase', 'DeepSeek', 'LLM']))
    expect(terms).not.toContain('产品经理')
  })

  it('serializes a bounded clean value for the local WebSocket service', () => {
    expect(serializeAsrHotwords([' DeepSeek ', 'RAG', '产品经理'])).toBe('DeepSeek RAG')
  })
})
