import type { IntentReview } from '../../shared/intentReview'
import { INTENT_REVIEW_RULES, intentReviewHash, intentReviewInput, parseIntentReview } from '../../shared/intentReview'
import { providerForModel } from '../../shared/modelCatalog'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { redactCredentialText } from '../../shared/sourceQuality'
import { getSecret, loadState } from './storage'
import { prepareStructuredModelRequest, requestStructuredModel } from './structuredModel'
import { runAiOperation } from './aiTasks'

const jobs = new Map<string, AbortController>()
export function cancelIntentReview(sessionId: string): void { jobs.get(sessionId)?.abort() }
export async function generateIntentReview(sessionId: string): Promise<IntentReview> {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 160) throw new Error('面试记录编号无效。')
  if (jobs.has(sessionId)) throw new Error('本场意图核对正在进行，请等待或取消。')
  const controller = new AbortController(); jobs.set(sessionId, controller)
  return runAiOperation<IntentReview>('intent-review', async () => {
    let apiKey = '', endpoint = ''
    try {
      const state = await loadState(), session = state.sessions.find((item) => item.id === sessionId)
      if (!session?.endedAt) throw new Error('结束面试并保存后才能核对意图。')
      const input = intentReviewInput(session)
      if (!input.dialogue.some((item) => item.speaker === 'interviewer')) throw new Error('没有面试官实际转写可核对；不会用 AI 答案替代。')
      const data = JSON.stringify(input)
      if (data.length > 60000) throw new Error('本场实际对话超过本次核对的60000字符范围，未截断或发起调用；原文保留，可先逐题查看。')
      const provider = providerForModel(state, 'intent-review'); endpoint = provider.endpoint
      apiKey = provider.kind === 'mock' ? '' : await getSecret(provider.id)
      if (provider.kind !== 'mock' && !apiKey) throw new Error('请先配置所选意图核对模型的密钥。')
      const prompt = INTENT_REVIEW_RULES + '\n实际记录：\n' + redactCredentialText(data)
      let trace = prepareStructuredModelRequest(provider, prompt, '面试意图核对', 1800).trace
      const raw = provider.kind === 'mock' ? '{"items":[]}' : await requestStructuredModel(provider, apiKey, prompt, '面试意图核对', 1800, { signal: controller.signal, onPrepared: (value) => { trace = value } })
      controller.signal.throwIfAborted()
      const latest = (await loadState()).sessions.find((item) => item.id === sessionId)
      if (!latest || intentReviewHash(latest) !== intentReviewHash(session)) throw new Error('本场原文已更正或记录已删除，本次结果未采用，请重新核对。')
      return { version: 1, sourceHash: intentReviewHash(session), createdAt: Date.now(), dismissed: false, localOnly: provider.kind === 'mock', items: parseIntentReview(raw, session), trace }
    } catch (error) { throw new Error(controller.signal.aborted ? '意图核对已取消，原记录不变。' : providerErrorMessage(error, { apiKey, endpoint }, '意图核对失败，原记录保留。')) }
  }, undefined, sessionId).finally(() => jobs.delete(sessionId))
}
