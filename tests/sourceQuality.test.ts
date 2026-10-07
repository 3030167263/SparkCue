import { describe, expect, it, vi } from 'vitest'
import { analyzeSourceQuality, containsCredentialText, isUsableSourceStatement, redactCredentialText, sourceAnalysisText } from '../src/shared/sourceQuality'
import { extractLocalCapabilityCards, validateCapabilityCard } from '../src/shared/capabilityCards'
import { generateJobCapabilityMatrix } from '../src/shared/jobCapabilityMatrix'
import { createInterviewProject } from '../src/shared/interviewProjects'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { rebuildQualityFilteredPreparation } from '../src/shared/preparationQuality'
import { createUserPreparationTask, generatePreparationTasks } from '../src/shared/preparationTasks'
import { callPreparationModel } from '../src/main/services/capabilityExtraction'
import { parseJobAnalysis } from '../src/main/services/jobAnalysis'
import { providerErrorMessage } from '../src/shared/providerPrivacy'
import type { GenerateAnswerRequest, KnowledgeDocument } from '../src/shared/types'

// Synthetic only, never an account credential.
const sampleCredential = `sk-${'synthetic_only_'.repeat(3)}`
function project(resume = '项目经历\n负责客户接待，处理投诉，将时长缩短20%。', jd = '岗位要求：\n具有客户服务经验\n岗位职责：负责售后维护和投诉处理') {
  const document = (id: string, type: KnowledgeDocument['type'], content: string): KnowledgeDocument => ({
    id, rootId: id, shortId: id, version: 1, name: `合成-${id}`, type, content, contentHash: fingerprintContent(content), createdAt: 1,
    metadata: { structure: parseDocumentStructure(content, type), ...(type === 'job-description' ? { jobDescription: { companyName: '合成公司', jobTitle: '客服', jobRequirements: content } } : {}) }
  })
  return createInterviewProject([document('cv', 'resume', resume), document('jd', 'job-description', jd)], { companyName: '合成公司', targetRole: '客服', round: '初试', primaryResumeId: 'cv', jobDescriptionId: 'jd', supplementaryResumeIds: [], workMaterialIds: [] }, 1)
}

describe('source quality without altering original documents', () => {
  it.each(['API Key: [REDACTED]', 'password="[凭据已隐藏]"', 'https://example.invalid?api_key=%5BREDACTED%5D&region=cn'])('does not reject masked placeholders %s', (value) => {
    expect(containsCredentialText(value)).toBe(false)
    expect(redactCredentialText(value)).toBe(value)
  })
  it.each([sampleCredential, 'Bearer synthetic.secret-token', 'API Key: synthetic-example-secret', '密钥：synthetic-example-secret', 'password="syntheticPassword"'])('withholds a synthetic credential %s', (value) => {
    expect(containsCredentialText(value)).toBe(true)
    expect(redactCredentialText(value)).not.toBe(value)
    expect(analyzeSourceQuality(value).some((item) => item.kind === 'credential')).toBe(true)
    expect(JSON.stringify(analyzeSourceQuality(value))).not.toContain('synthetic-example-secret')
    expect(isUsableSourceStatement(value)).toBe(false)
  })
  it.each(['熟悉 API Key 的安全管理方法', '负责 GitHub 项目维护', '了解 token 成本与 API 调用', '熟悉 SQL 和用户需求分析', '创建客户密码重置流程'])('preserves useful source %s', (value) => {
    expect(containsCredentialText(value)).toBe(false)
    expect(isUsableSourceStatement(value)).toBe(true)
    expect(sourceAnalysisText(value)).toBe(value)
  })
  it.each(['立即沟通', '收藏职位', '分享职位', '[第 1 页]', '上一页', '点击查看更多'])('excludes page residue %s', (value) => {
    expect(analyzeSourceQuality(value)[0].kind).toBe('copy-noise')
    expect(isUsableSourceStatement(value)).toBe(false)
  })
  it.each(['\n', '\r\n'])('keeps exact JD source spans with %j', (newline) => {
    const input = ['岗位要求：', `- ${sampleCredential}`, '立即沟通', '熟悉客户服务；收藏职位；具有投诉处理经验', '---'].join(newline)
    const item = project(undefined, input)
    const jd = item.snapshots[0].jobDescription
    const rows = generateJobCapabilityMatrix(item, []).filter((row) => row.sourceLevel === 'jd-explicit')
    expect(rows).toHaveLength(2)
    expect(sourceAnalysisText(input)).toHaveLength(input.length)
    expect(jd.content).toBe(input)
    for (const row of rows) expect(input.slice(row.sourceAnchor!.range.start, row.sourceAnchor!.range.end)).toBe(row.sourceAnchor!.quote)
    expect(JSON.stringify(rows)).not.toContain(sampleCredential)
  })
  it('recovers real actions and outcomes after a negative baseline', () => {
    const item = project('项目经历\n原来没有自动化流程，后来我搭建了处理系统，处理时长缩短20%。\n我没有负责销售业绩30万元。')
    const cards = extractLocalCapabilityCards(item)
    expect(cards).toHaveLength(1)
    expect(cards[0].confirmedActions.some((fact) => fact.originalText.includes('搭建'))).toBe(true)
    expect(cards[0].confirmedResults.some((fact) => fact.originalText.includes('缩短20%'))).toBe(true)
    expect(cards[0].confirmedMetrics.some((fact) => fact.originalText.includes('30'))).toBe(false)
    expect(validateCapabilityCard(cards[0], [item.snapshots[0].primaryResume])).toEqual([])
  })
  it('preserves UTF-16 positions after an excluded emoji clause', () => {
    const value = `🔐 API Key: ${sampleCredential}\n岗位要求：熟悉客户维护`
    const safe = sourceAnalysisText(value)
    expect(safe.length).toBe(value.length)
    expect(safe.indexOf('熟悉客户维护')).toBe(value.indexOf('熟悉客户维护'))
  })
  it('handles an unpunctuated contrast without inventing negative metrics', () => {
    const item = project('项目经历\n原来没有系统但我搭建了客户管理流程，将时长缩短20%。')
    const card = extractLocalCapabilityCards(item)[0]
    expect(card.confirmedActions.some((fact) => fact.originalText.includes('搭建'))).toBe(true)
    expect(validateCapabilityCard(card, [item.snapshots[0].primaryResume])).toEqual([])
  })
  it('keeps valid adjacent experience but never makes a credential a fact', () => {
    const item = project(`项目经历\nAPI Key: ${sampleCredential}，我负责售后维护。`)
    const cards = extractLocalCapabilityCards(item)
    expect(cards[0].confirmedActions[0].originalText).toBe('我负责售后维护')
    expect(JSON.stringify(cards)).not.toContain(sampleCredential)
    expect(validateCapabilityCard(cards[0], [item.snapshots[0].primaryResume])).toEqual([])
  })
  it('protects diagnostics before truncating', () => {
    const value = providerErrorMessage(`failure ${sampleCredential}`, {}, '失败', 20)
    expect(value).not.toContain('synthetic')
  })
  it('uses the same masked modules in preview and model messages', () => {
    const workspace = createPromptWorkspaceFromState(createDefaultState())
    const request: GenerateAnswerRequest = { requestId: 'synthetic', providerId: 'mock', stage: 'final', question: sampleCredential,
      role: '客服', answerLength: 'standard', groundingLevel: 5, transcriptContext: sampleCredential, customInstructions: '', evidence: [{ documentId: 'jd', documentName: '合成JD', quote: sampleCredential, score: 1 }], language: 'zh', framework: 'direct' }
    const result = assemblePrompt(workspace, request)
    expect(JSON.stringify(result.modules)).not.toContain(sampleCredential)
    expect(JSON.stringify(result.messages)).not.toContain(sampleCredential)
    expect(result.modules.find((row) => row.id === 'runtime-current-input')!.inclusionReason).toContain('凭据已隐藏')
    expect(request.question).toBe(sampleCredential)
  })
  it('rejects credential-bearing AI requirements despite an exact quote', () => {
    const item = project(undefined, `岗位要求\n${sampleCredential}`)
    expect(() => parseJobAnalysis(JSON.stringify([{ name: '客户服务', definition: '定义', quote: sampleCredential, sourceLevel: 'jd-explicit', importance: 'high', observationCriteria: ['观察'], questionDirections: [], links: [] }]), item, [])).toThrow('凭据')
  })
  it('only rebuilds active preparation on an explicit pure action, retaining history and raw source', () => {
    const item = project(undefined, `岗位要求\n${sampleCredential}\n熟悉客户维护`)
    const task = createUserPreparationTask({ project: item, title: '合成已完成记录', type: 'answer-preparation', reason: '测试', completionCriteria: '测试' })
    const existing = { ...task, status: 'completed' as const }
    const before = JSON.stringify(item)
    const rebuilt = rebuildQualityFilteredPreparation(item, [], [existing], 5)
    expect(JSON.stringify(item)).toBe(before)
    expect(rebuilt.preparationTasks).toContain(existing)
    expect(rebuilt.jobCapabilities.some((row) => row.sourceAnchor?.quote === '熟悉客户维护')).toBe(true)
    expect(JSON.stringify(rebuilt.jobCapabilities)).not.toContain(sampleCredential)
    const legacy = { ...rebuilt.jobCapabilities[0], name: sampleCredential }
    expect(generatePreparationTasks(item, [legacy], [], []).some((row) => containsCredentialText(row.title))).toBe(false)
  })
  it('masks preparation transport both ways without a real API call', async () => {
    const provider = createDefaultState().providers.find((item) => item.kind === 'openai-compatible')!
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: sampleCredential } }] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    try {
      const answer = await callPreparationModel(provider, 'synthetic-auth', `分析 ${sampleCredential}`)
      expect(String(fetchMock.mock.calls[0][1]?.body)).not.toContain(sampleCredential)
      expect(answer).not.toContain(sampleCredential)
    } finally { fetchMock.mockRestore() }
  })
  it.each(['openai-compatible', 'anthropic', 'gemini'] as const)('protects the %s evaluation transport used by old plan snapshots', async (kind) => {
    const { requestStructuredModel } = await import('../src/main/services/structuredModel')
    const provider = { ...createDefaultState().providers[0], kind }
    const payload = kind === 'anthropic' ? { content: [{ text: sampleCredential }] }
      : kind === 'gemini' ? { candidates: [{ content: { parts: [{ text: sampleCredential }] } }] }
        : { choices: [{ message: { content: sampleCredential } }] }
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }))
    try {
      const answer = await requestStructuredModel(provider, 'synthetic-auth', `核对历史回答 ${sampleCredential}`, '合成核验')
      expect(String(fetchMock.mock.calls[0][1]?.body)).not.toContain(sampleCredential)
      expect(answer).not.toContain(sampleCredential)
      expect(JSON.stringify(fetchMock.mock.calls[0][1]?.headers)).toContain('synthetic-auth')
    } finally { fetchMock.mockRestore() }
  })
})
