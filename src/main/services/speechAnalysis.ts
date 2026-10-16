import { createHash } from 'node:crypto'
import { getSecret, loadState } from './storage'
import { loadPromptWorkspace } from './promptStorage'
import { loadSpeechStyle, commitSpeechAnalysis } from './speechStyle'
import { speechVersionUsable } from '../../shared/speechStyle'
import { publishedPromptSchemeSnapshot } from '../../shared/promptSchemes'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { buildProviderRequest, sanitizeEndpoint, sanitizeRequestBody } from './promptRuntime'
import { DEFAULT_SPEECH_ANALYSIS_PROMPT, SPEECH_ANALYSIS_TEMPLATE_REVISION, parseSpeechAnalysis, type SpeechAnalysisInput, type SpeechAnalysisPreview } from '../../shared/speechAnalysis'
import type { GenerateAnswerRequest, ProviderProfile } from '../../shared/types'

const tasks = new Map<string, AbortController>()
async function buildAnalysis(versionId: string) {
  const [state, prompts, speech] = await Promise.all([loadState(), loadPromptWorkspace(), loadSpeechStyle()])
  const version = speech.versions.find((item) => item.id === versionId)
  if (!version || !speechVersionUsable(speech, version)) throw new Error('请先生成可用的本地表达版本。')
  const samples = version.samples.map((ref) => speech.samples.find((item) => item.id === ref.id && item.contentHash === ref.contentHash)!).filter((item) => item.included && item.mode !== 'read-aloud').slice(0, 10)
  if (samples.length < 3 || samples.reduce((total, item) => total + (item.text.match(/\p{Script=Han}/gu)?.length ?? 0), 0) < 300) throw new Error('AI 分析至少需要 3 条本人自然表达、合计 300 汉字。')
  const snapshot = publishedPromptSchemeSnapshot(prompts, prompts.currentSchemeId)
  const connection = state.providers.find((provider) => provider.id === snapshot.model.providerId)
  if ((!connection || !connection.enabled) && !state.settings.modelBindings) throw new Error('当前方案的模型未启用，请先检查模型连接。')
  const provider = normalizeProviderProfile(state.settings.modelBindings ? providerForModel(state, 'speech-style') : { ...connection!, ...snapshot.model, id: connection!.id }).provider
  const sampleRefs = samples.map(({ id, contentHash }) => ({ id, contentHash }))
  const messages: SpeechAnalysisPreview['messages'] = [{ role: 'system', content: speech.analysisPrompt ?? DEFAULT_SPEECH_ANALYSIS_PROMPT }, { role: 'user', content: JSON.stringify({ samples: samples.map(({ id, text }) => ({ sampleId: id, text })) }) }]
  const request: GenerateAnswerRequest = { requestId: 'speech-analysis-preview', providerId: provider.id, question: '', role: '', stage: 'final', groundingLevel: 5, answerLength: 'detailed', transcriptContext: '', evidence: [], language: 'zh', framework: 'direct', customInstructions: '' }
  const built = buildProviderRequest(provider, request, messages)
  if (provider.kind === 'gemini') { built.endpoint = built.endpoint.replace(':streamGenerateContent?alt=sse', ':generateContent'); delete built.body.stream }
  else built.body.stream = false
  const providerRequest = { endpoint: sanitizeEndpoint(built.endpoint), body: sanitizeRequestBody(built.body) as Record<string, unknown> }
  const previewHash = createHash('sha256').update(JSON.stringify({ versionId, sampleRefs, providerRequest, template: SPEECH_ANALYSIS_TEMPLATE_REVISION })).digest('hex')
  const preview: SpeechAnalysisPreview = { versionId, previewHash, providerId: provider.id, providerName: provider.name, model: provider.model, sampleRefs, messages, providerRequest, warnings: samples.length < version.profile.naturalTurnCount ? ['本次只分析当前版本前 10 条自然表达，其余样本保留但不发送。'] : [] }
  return { preview, provider, built }
}
export async function previewSpeechAnalysis(versionId: string): Promise<SpeechAnalysisPreview> { return (await buildAnalysis(versionId)).preview }
export function cancelSpeechAnalysis(requestId: string): void { tasks.get(requestId)?.abort() }
async function invoke(provider: ProviderProfile, built: Awaited<ReturnType<typeof buildAnalysis>>['built'], key: string, signal: AbortSignal): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (provider.kind === 'anthropic') { headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01' }
  else if (provider.kind === 'gemini') headers['x-goog-api-key'] = key
  else headers.Authorization = `Bearer ${key}`
  const response = await fetch(built.endpoint, { method: 'POST', headers, body: JSON.stringify(built.body), signal })
  if (!response.ok) throw new Error(`表达分析请求失败（${response.status}）：${providerErrorMessage(await response.text(), { apiKey: key, endpoint: built.endpoint })}`)
  const value = await response.json() as { choices?: Array<{ message?: { content?: string } }>; content?: Array<{ text?: string }>; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
  return provider.kind === 'anthropic' ? value.content?.map((item) => item.text ?? '').join('') ?? '' : provider.kind === 'gemini' ? value.candidates?.[0]?.content?.parts?.map((item) => item.text ?? '').join('') ?? '' : value.choices?.[0]?.message?.content ?? ''
}
export async function analyzeSpeechStyle(input: SpeechAnalysisInput) {
  if (!input?.confirmed || typeof input.requestId !== 'string' || !input.requestId || input.requestId.length > 160) throw new Error('请先查看发送预览并确认允许本次分析。')
  if (tasks.has(input.requestId)) throw new Error('这个表达分析任务正在进行。')
  const controller = new AbortController()
  tasks.set(input.requestId, controller)
  const timeout = setTimeout(() => controller.abort(), 60000)
  let key = '', endpoint = ''
  try {
    const prepared = await buildAnalysis(input.versionId)
    endpoint = prepared.built.endpoint
    if (prepared.preview.previewHash !== input.previewHash) throw new Error('样本、模型或规则已变化，请重新预览并确认。')
    key = prepared.provider.kind === 'mock' ? '' : await getSecret(prepared.provider.id)
    if (prepared.provider.kind !== 'mock' && !key) throw new Error('当前模型未配置密钥。')
    const raw = prepared.provider.kind === 'mock' ? JSON.stringify({ summary: '根据选中样本整理的表达候选偏好。', traits: [{ category: 'organization', label: '先说明判断，再解释下一步', guidance: '先用一句话回应重点，再说明理由与可执行的下一步；不照搬样本经历。', sampleIds: prepared.preview.sampleRefs.map((item) => item.id) }] }) : await invoke(prepared.provider, prepared.built, key, controller.signal)
    if (controller.signal.aborted) throw new Error('表达分析已取消或超时。')
    const parsed = parseSpeechAnalysis(raw, prepared.preview.sampleRefs.map((item) => item.id))
    const latest = await buildAnalysis(input.versionId)
    if (latest.preview.previewHash !== input.previewHash) throw new Error('分析期间样本或设置已变化，结果未保存。')
    return await commitSpeechAnalysis(input.versionId, { ...parsed, templateRevision: SPEECH_ANALYSIS_TEMPLATE_REVISION, sampleRefs: prepared.preview.sampleRefs, providerId: prepared.provider.id, model: prepared.provider.model, providerRequest: prepared.preview.providerRequest }, controller.signal)
  } catch (error) { throw new Error(controller.signal.aborted ? '表达分析已取消或超时，原样本与版本保留。' : providerErrorMessage(error, { apiKey: key, endpoint }, '表达分析失败')) }
  finally { clearTimeout(timeout); tasks.delete(input.requestId) }
}
import { aiFetch as fetch } from './aiTasks'
import { providerForModel } from '../../shared/modelCatalog'
