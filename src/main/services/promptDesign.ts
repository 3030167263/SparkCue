import { createHash } from 'node:crypto'
import type { PromptDesignInput, PromptDesignResult, PromptDesignStatus } from '../../shared/promptDesign'
import { PROMPT_DESIGN_BOUNDARY, parsePromptAnalysis, parsePromptDesign, promptDesignChunks } from '../../shared/promptDesign'
import { purposeModel, providerForModel } from '../../shared/modelCatalog'
import { currentPromptConfiguration, effectivePromptSnapshot } from '../../shared/promptConfiguration'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { loadState, getSecret } from './storage'
import { loadPromptWorkspace, configurePromptSnapshot } from './promptStorage'
import { requestStructuredModel } from './structuredModel'
import { listAiTasks, runAiOperation, updateAiTaskProgress } from './aiTasks'

const statuses = new Map<string, PromptDesignStatus>()
const jobs = new Map<string, Promise<PromptDesignStatus>>()
const controllers = new Map<string, AbortController>()
async function context(input: PromptDesignInput) {
  if (!input || typeof input.requestId !== 'string' || !input.requestId.trim() || input.requestId.length > 160 || !Array.isArray(input.documentIds) || input.documentIds.length > 40 || typeof input.role !== 'string' || input.role.length > 500 || typeof input.preferences !== 'string' || input.preferences.length > 3000) throw new Error('AI 写规则的输入范围无效。')
  const [state, workspace] = await Promise.all([loadState(), loadPromptWorkspace()])
  const ids = [...new Set(input.documentIds)]
  const documents = ids.map((id) => state.documents.find((item) => item.id === id))
  if (documents.some((item) => !item) || !documents.some((item) => item?.type === 'resume') || documents.filter((item) => item?.type === 'job-description').length !== 1) throw new Error('请选择至少一份简历、唯一 JD 和需要的材料；未选择的资料不会发送。')
  const valid = documents as NonNullable<typeof documents[number]>[]
  const snapshot = effectivePromptSnapshot(workspace)
  const model = purposeModel(state, 'prompt-design')
  const profile = state.providers.find((item) => item.id === model.providerId)
  const contextKey = createHash('sha256').update(JSON.stringify({ docs: valid.map((doc) => [doc.id, doc.type, doc.name, doc.content]), role: input.role, preferences: input.preferences, scheme: workspace.currentSchemeId, snapshot, model, endpoint: profile?.endpoint })).digest('hex')
  return { state, workspace, documents: valid, contextKey }
}
export async function promptDesignStatus(id: string): Promise<PromptDesignStatus> {
  if (statuses.has(id)) return structuredClone(statuses.get(id)!)
  const task = (await listAiTasks()).find((item) => item.id === id && item.purpose === 'prompt-design')
  if (task?.result) return structuredClone(task.result as unknown as PromptDesignStatus)
  return { requestId: id, phase: 'idle', completedChunks: 0, totalChunks: 0, message: '尚未生成规则；当前回答配置不变。' }
}
export function cancelPromptDesign(id: string): void { controllers.get(id)?.abort() }
export async function clearPromptDesign(): Promise<void> { for (const controller of controllers.values()) controller.abort(); await Promise.allSettled([...jobs.values()]); statuses.clear() }
export function startPromptDesign(input: PromptDesignInput): Promise<PromptDesignStatus> {
  if (jobs.has(input.requestId)) return jobs.get(input.requestId)!
  const controller = new AbortController(); controllers.set(input.requestId, controller)
  const job = runAiOperation('prompt-design', async () => {
    let completedChunks = 0, totalChunks = 0, apiKey = '', endpoint = ''
    const update = (phase: PromptDesignStatus['phase'], message: string, result?: PromptDesignResult) => { const status = { requestId: input.requestId, phase, message, completedChunks, totalChunks, result }; statuses.set(input.requestId, status); return status }
    try {
      const current = await context(input)
      const provider = providerForModel(current.state, 'prompt-design'); endpoint = provider.endpoint
      const chunks = promptDesignChunks(current.documents)
      if (chunks.length > 40) throw new Error('本次资料超过40块（每块6000字符），请缩小范围；没有截断资料或发起调用。')
      totalChunks = chunks.length + 1
      updateAiTaskProgress(0, totalChunks)
      apiKey = provider.kind === 'mock' ? '' : await getSecret(provider.id)
      if (provider.kind !== 'mock' && !apiKey) throw new Error('请先配置所选 AI 写规则模型的密钥。')
      const analyses: string[] = [], requests: PromptDesignResult['requests'] = []
      for (const chunk of chunks) {
        controller.signal.throwIfAborted()
        update('analysing', `逐块阅读 ${chunk.name} · 已完成 ${completedChunks}/${totalChunks}（含最终规则整合）；等待模型时不虚构进度。`)
        const prompt = `你为候选人设计本场面试的回答策略。${PROMPT_DESIGN_BOUNDARY}\n逐块分析下面资料：识别岗位匹配、可用锚点、可能追问、矛盾与缺口；只分析本块，不假装已经读完整份。返回JSON {"summary":"700字以内的分析，不把推断写成确认事实","quote":"本块300字以内连续逐字原文"}。\n目标岗位：${input.role}\n表达偏好：${input.preferences}\n资料 ${chunk.documentId} ${chunk.type} 第${chunk.index + 1}块：\n${chunk.text}`
        const raw = provider.kind === 'mock' ? JSON.stringify({ summary: `本地演示：${chunk.type} 的原文参考，不声称完成云端深度理解。`, quote: chunk.text.slice(0, 200) }) : await requestStructuredModel(provider, apiKey, prompt, 'AI 写规则：资料分析', 1800, { signal: controller.signal, onPrepared: (trace) => requests.push(trace.providerRequest) })
        const analysis = parsePromptAnalysis(raw, chunk.text)
        analyses.push(JSON.stringify({ source: chunk.documentId, type: chunk.type, block: chunk.index + 1, ...analysis }))
        completedChunks++; updateAiTaskProgress(completedChunks, totalChunks)
      }
      controller.signal.throwIfAborted()
      update('composing', '资料块已覆盖，正在整合本场可编辑的回答策略；尚未改动当前配置。')
      const prompt = `基于全部逐块分析，为快速回答模型写一份本场面试策略，不生成面试答案、不输出思维链。${PROMPT_DESIGN_BOUNDARY}\n应包含岗位重点、提问/追问/聊天的应对方式、相关事实的选用方法、未知信息处理、自然口语及被打断后的承接。不要把资料全文复制到规则里，正式回答另有原文。输出JSON {"summary":"分析概括","prompt":"至少80字的可直接执行的规则，分小节","focus":["重点"],"risks":["缺口或需核实项"]}。\n当前回答控制（只补充策略，不覆盖）：${JSON.stringify({ level: effectivePromptSnapshot(current.workspace).groundingLevel, detail: effectivePromptSnapshot(current.workspace).answerLength, personalFactPolicy: effectivePromptSnapshot(current.workspace).naturalAnswer?.supplementPolicy ?? "真实事实与通用思路分开", groupMode: current.state.settings.groupInterview?.mode })}\n目标岗位：${input.role}\n用户偏好：${input.preferences}\n全部分析（模型推断不等于个人事实）：\n${analyses.join('\n')}`
      const raw = provider.kind === 'mock' ? JSON.stringify({ summary: '本地演示规则，未调用云端模型，不代表已深度分析。', prompt: `# 本场策略（本地演示）\n先直接回应对方当前关心的内容，围绕已选简历与JD核对相关经历。追问只补新增细节；聊天用自然短句承接，不硬套完整项目。若对方打断，先回应新的重点，再按需接回主线。未知信息给出我会如何处理的方案，不将预测题、行业材料或他人案例包装为自己经历。`, focus: ['先回应问题，再用真实资料支撑'], risks: ['请使用实际模型分析后再评估策略质量。'] }) : await requestStructuredModel(provider, apiKey, prompt, 'AI 写规则：策略整合', 3800, { signal: controller.signal, onPrepared: (trace) => requests.push(trace.providerRequest) })
      const parsed = parsePromptDesign(raw)
      controller.signal.throwIfAborted()
      if ((await context(input)).contextKey !== current.contextKey) throw new Error('分析期间资料、模型或回答配置已改变；旧结果未采用，请重新生成。')
      completedChunks++; updateAiTaskProgress(completedChunks, totalChunks)
      const result: PromptDesignResult = { input: structuredClone(input), ...parsed, prompt: `${parsed.prompt}\n\n## 事实与控制边界（采用时一并可见）\n${PROMPT_DESIGN_BOUNDARY}`, requests, contextKey: current.contextKey, schemeId: current.workspace.currentSchemeId, revisionId: currentPromptConfiguration(current.workspace)?.id ?? '', localOnly: provider.kind === 'mock', coverage: current.documents.map((doc) => ({ documentId: doc.id, name: doc.name, characters: doc.content.length, chunks: chunks.filter((chunk) => chunk.documentId === doc.id).length })) }
      return update('ready', `${result.localOnly ? '本地演示' : 'AI 规则'}已生成，覆盖 ${completedChunks}/${totalChunks}；请预览，再明确采用。`, result)
    } catch (error) { return update(controller.signal.aborted ? 'cancelled' : 'failed', controller.signal.aborted ? '已取消，当前规则没有改变。' : providerErrorMessage(error, { apiKey, endpoint }, '生成失败，当前规则没有改变。')) }
  }, input.requestId).finally(() => { jobs.delete(input.requestId); controllers.delete(input.requestId); if (statuses.size > 50) for (const id of statuses.keys()) if (!jobs.has(id) && id !== input.requestId) { statuses.delete(id); break } })
  jobs.set(input.requestId, job); return job
}
export async function applyPromptDesign(input: PromptDesignInput) {
  const status = await promptDesignStatus(input.requestId), result = status.result
  if (status.phase !== 'ready' || !result) throw new Error('此任务没有可采用的规则。')
  const current = await context(input)
  if (result.contextKey !== current.contextKey) throw new Error('所选资料、模型或回答配置已变化，规则已过期；未覆盖当前设置。')
  const snapshot = effectivePromptSnapshot(current.workspace)
  const sourceScope = { jobDescriptionId: current.documents.find((doc) => doc.type === 'job-description')!.id, resumeIds: current.documents.filter((doc) => doc.type === 'resume').map((doc) => doc.id), materialIds: current.documents.filter((doc) => !['resume', 'job-description'].includes(doc.type)).map((doc) => doc.id) }
  snapshot.modules = snapshot.modules.filter((module) => module.id !== 'ai-interview-strategy')
  snapshot.modules.push({ id: 'ai-interview-strategy', key: 'ai-interview-strategy', label: 'AI 生成的本场策略', technicalName: 'ai_interview_strategy', description: '基于已选资料生成的答题与聊天策略，原文事实另由每次检索提供。', impact: '仅在绑定匹配 JD、简历和补充材料时用于下一次回答；可编辑、停用或移除。', category: 'answer', content: result.prompt, sourceScope, order: 65, enabled: true, editable: true, origin: 'user-custom', templateRevision: 'sparkcue-0.5.11-ai-design-v1', warnings: [] })
  return configurePromptSnapshot({ schemeId: current.workspace.currentSchemeId, baseRevision: currentPromptConfiguration(current.workspace)?.id, snapshot, notes: '采用 AI 基于资料生成的本场策略（原规则及历史保留）' })
}
