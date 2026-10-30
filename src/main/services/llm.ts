import type { BrowserWindow } from 'electron'
import { normalizeOutputTokens } from '../../shared/outputTokens'
import type {
  GenerateAnswerRequest,
  PromptExecutionTrace,
  PromptPreviewInput,
  PromptTestInput,
  ProviderProfile,
  ProviderTestResult,
  RuntimeLatencyTrace,
  StreamChunk
} from '../../shared/types'
import { groundingGuidance } from '../../shared/grounding'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import { beginRuntimeLatencyTrace, recordBodyChunk } from '../../shared/runtimeTelemetry'
import { loadPromptWorkspace } from './promptStorage'
import { preparePromptExecution, type PreparedPromptExecution } from './promptRuntime'
import { getSecret, loadState } from './storage'
import { latencyTuning, openAiTokenLimit } from './providerOptions'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { firstMeaningfulSpeechSentence, SpeechStreamDecoder } from '../../shared/speechAnswer'
import { mockNaturalAnswer } from '../../shared/naturalMock'
import { hydrateNaturalPreparation } from './naturalPreparation'
import { hydrateWorkbenchPreparation } from './preparationWorkbench'
import { hydrateMaterialContext } from './materialPreparation'
import { hydrateSpeakingStyle } from './speechStyle'
import { hydrateIntentCorrections } from '../../shared/intentReview'
import { recordProviderResponse } from '../../shared/providerUsage'
import { fingerprintContent } from '../../shared/documentIdentity'
import { cancelSpeechSupportRepair, cancelSpeechSupportRepairs, scheduleSpeechSupportRepair } from './speechSupportRepair'

const activeRequests = new Map<string, AbortController>()
const speechStreams = new Map<string, { decoder: SpeechStreamDecoder; onSentence: () => void }>()
const responseTimings = new Map<string, RuntimeLatencyTrace>()
const answerObservers = new Map<string, (chunk: StreamChunk) => void>()
export function observeAnswerChunks(requestId: string, observer: (chunk: StreamChunk) => void): () => void {
  answerObservers.set(requestId, observer)
  return () => { if (answerObservers.get(requestId) === observer) answerObservers.delete(requestId) }
}

/** Main validates the sender window; acknowledge only renderer-observed text.
 * Keep bounded completed traces because very short responses can finish before paint. */
export function acknowledgeAnswerPresentation(requestId: string, at: number, surface: 'main' | 'panel'): RuntimeLatencyTrace | undefined {
  const timing = responseTimings.get(requestId)
  if (!timing?.firstBodyCharacterAt || timing.firstBodyVisibleAt || !Number.isFinite(at) || at < timing.firstBodyCharacterAt || at > Date.now() + 100 || at < Date.now() - 5000) return undefined
  timing.firstBodyVisibleAt = at
  timing.presentationSurface = surface
  return { ...timing }
}

function emit(window: BrowserWindow, chunk: StreamChunk, alreadyDecoded = false): void {
  const speech = speechStreams.get(chunk.requestId)
  if (speech && !alreadyDecoded) {
    const text = chunk.text ? speech.decoder.push(chunk.text) : ''
    if (text && firstMeaningfulSpeechSentence(speech.decoder.currentAnswer())) speech.onSentence()
    chunk = { ...chunk, text }
    if (chunk.done) {
      const completed = speech.decoder.finish()
      chunk = { ...chunk, text: chunk.text + completed.text, speechSupport: completed.support }
    }
    if (!chunk.text && !chunk.done && !chunk.error) return
  }
  if (speech && alreadyDecoded && chunk.text && firstMeaningfulSpeechSentence(speech.decoder.currentAnswer())) speech.onSentence()
  const timing = responseTimings.get(chunk.requestId)
  if (timing) {
    recordBodyChunk(timing, chunk.text, Date.now())
    chunk = { ...chunk, runtimeLatency: { ...timing }, ...(chunk.promptTrace ? { promptTrace: { ...chunk.promptTrace, runtimeLatency: { ...timing } } } : {}) }
  }
  try { answerObservers.get(chunk.requestId)?.(chunk) } catch { /* A practice observer must not affect answer streaming. */ }
  if (!window.isDestroyed()) window.webContents.send('llm:chunk', chunk)
}

function clampTemperature(value: number): number {
  return Math.min(2, Math.max(0, Number.isFinite(value) ? value : 0.25))
}

function outputTokens(provider: ProviderProfile, request: GenerateAnswerRequest): number {
  const configured = normalizeOutputTokens(provider.maxOutputTokens, { providerId: provider.id, model: provider.model })
  if (request.stage === 'outline') return Math.min(250, configured)
  if (request.interactionMode === 'chat') return Math.min(request.answerLength === 'brief' ? 180 : 320, configured)
  const cap = request.answerLength === 'brief' ? 240 : request.answerLength === 'standard' ? 520 : 900
  return Math.min(cap, configured)
}

export function buildPrompt(request: GenerateAnswerRequest): string {
  const grounding = groundingGuidance(request.groundingLevel)
  const candidateFacts = request.candidateContext?.facts?.filter((item) => item.trim()).slice(0, 16) ?? []
  const candidateIdentity = request.candidateContext?.name?.trim()
  const candidateContext = candidateFacts.length
    ? [
        '已在面试开始前扫描并绑定的候选人简历事实（均来自本机资料）：',
        ...(candidateIdentity ? [`候选人姓名：${candidateIdentity}`] : []),
        ...candidateFacts.map((fact, index) => `${index + 1}. ${fact}`)
      ].join('\n')
    : '未提取到可直接使用的候选人事实；不得猜测姓名、公司、项目或成绩。'
  const evidence = request.evidence.length
    ? request.evidence.map((item, index) => `[资料${index + 1}] [${item.documentName}] ${item.quote}`).join('\n')
    : '没有找到与问题直接相关的用户资料。请给出通用参考答案，并明确提醒用户按真实经历修改。'
  const length = request.answerLength === 'brief'
    ? '只输出 3 到 5 条可快速扫读的简短要点，不写长段落'
    : request.answerLength === 'standard'
      ? '输出约 30 秒可口述答案，分成 2 个自然段'
      : '输出约 60 秒可口述答案，分成 3 个自然段并保留一个可核实的细节'
  const framework = request.framework === 'star'
    ? request.language === 'en'
      ? 'Use an explicit STAR structure with S (Situation), T (Task), A (Action), R (Result), then one short Reflection. Keep Action focused on the candidate’s personal contribution.'
      : '使用明确的 STAR 结构：S（情境）、T（任务）、A（行动）、R（结果），最后补充一句复盘；行动部分重点说明求职者个人贡献。'
    : request.language === 'en'
      ? 'Use a direct structure: conclusion first, supporting reasoning or a real example second, then relevance to the role.'
      : '使用直接回答结构：先给结论，再给理由或真实案例，最后说明与目标岗位的关联。'
  const stage = request.stage === 'outline'
    ? `仅输出回答骨架，最多 6 条，每条一句话，不要写完整答案。结构要求：${framework}`
    : `${length}。结构要求：${framework}`

  const customInstructions = request.customInstructions.trim()
    ? `用户补充要求：${request.customInstructions.trim()}\n仅在不编造经历、不违背真实性要求的前提下遵守。`
    : '用户没有提供额外表达要求。'

  const languageRule = request.language === 'en'
    ? 'The interviewer asked primarily in English. Answer in natural spoken English.'
    : '面试官主要使用中文提问，请使用自然、可口述的中文回答。'
  const groundingRule = grounding.policy === 'evidence-required'
    ? '资料约束：严格。任何第一人称经历、公司、项目、职责、数字或结果都必须由下方资料直接支持并添加对应 [资料N]；资料未覆盖时直接说明“资料中没有相关依据”，不要补写。'
    : grounding.policy === 'evidence-priority'
      ? '资料约束：资料优先。优先引用下方资料；没有直接依据时可以给通用思路，但必须与用户事实分开表达，绝不能把合理推测写成用户真实经历。'
      : '资料约束：通用练习优先。没有资料依据的内容必须以“【通用参考】”开头，并使用假设或建议语气；绝不能虚构用户的公司、项目、职责、数据、业绩或第一人称经历。'
  const distinctGroundingRule = [
    `本次资料约束档位：${request.groundingLevel}/10 · ${grounding.label}。`,
    `本档回答合同：${grounding.answerDirective}`,
    '必须按本档合同选择资料、开头和段落顺序，使同一问题在不同档位下形成实质不同的回答；不要在输出中提及档位、合同或系统提示。'
  ].join('\n')
  const priorAnswerRule = request.priorAnswer?.trim()
    ? [
        '用户刚刚切换了回答策略。下面是本题上一版草稿，仅用于避免复写：',
        request.priorAnswer.trim().slice(0, 1600),
        '不要复用上一版的开头、段落排序、例子选择或句式；在真实性边界内按本档合同重写。'
      ].join('\n')
    : '这是本题的首次生成；严格按当前档位合同组织。'

  if (request.interactionMode === 'chat') {
    const chatStage = request.stage === 'outline'
      ? '仅输出 2 到 4 条聊天回应要点，每条一句话；不要输出完整口述稿。'
      : request.language === 'en'
        ? 'Output one concise, clearly labelled optional expression that the user must verify and say themselves. Do not send, speak, or act as the user.'
        : '输出一段简短且明确标注“可选表达（请核实后自行说出）”的建议。它仅供用户核实后自行组织和说出，绝不代替用户发送、播放或发言。'
    return [
      '你是透明的面试聊天辅助，不是候选人，也不会代替候选人发言。',
      languageRule,
      '本轮属于面试聊天、寒暄、工作方式或岗位匹配交流。请帮助用户组织真实、自然、专业的回应；不要把建议伪装成候选人已经说出的内容。',
      '禁止编造用户不存在的公司、项目、职责、数据、业绩、价值观或个人偏好。没有资料依据时，只能提供清晰标记的通用回应思路，不能写成用户真实经历。',
      candidateIdentity
        ? `候选人姓名已由绑定简历提供：${candidateIdentity}。仅在确有必要时可作为资料事实引用，不要用占位符。`
        : '简历没有明确提供姓名；不要使用“某某某”或任何姓名占位符。',
      groundingRule,
      distinctGroundingRule,
      priorAnswerRule,
      request.evidence.length
        ? '引用具体资料事实时，在对应句末添加 [资料N]；不要为通用表达伪造资料标记。'
        : '当前没有直接资料依据，不要输出任何 [资料N] 标记，并提示用户按真实情况确认。',
      chatStage,
      customInstructions,
      `目标岗位：${request.role || '未填写'}`,
      `面试官表达：${request.question}`,
      `最近对话：${request.transcriptContext || '无'}`,
      `候选人简历事实：\n${candidateContext}`,
      `可用资料：\n${evidence}`
    ].join('\n\n')
  }

  return [
    '你是面试回答辅助工具。内容必须自然、诚实、第一人称、方便口述。',
    languageRule,
    '禁止编造用户不存在的公司、项目、职责、数据或业绩。',
    candidateIdentity
      ? `候选人姓名已由绑定简历明确提供：${candidateIdentity}。当问题是自我介绍或需要姓名时，直接使用这个姓名，绝不能使用“某某某”“候选人”或占位符。`
      : '简历没有明确提供姓名时，不要使用“某某某”或任何姓名占位符；直接从经历和能力开始作答。',
    '下方“候选人简历事实”是已绑定简历的预扫描结果。回答应优先把其中可直接支持问题的事实写成第一人称表述；资料未覆盖的部分必须遵循资料约束，不能补写成真实经历。',
    groundingRule,
    distinctGroundingRule,
    priorAnswerRule,
    request.evidence.length
      ? '使用资料中的具体事实时，必须在对应句末添加 [资料N]，N 必须对应下方资料编号；通用建议不要伪造资料标记。'
      : '当前没有资料依据，不要输出任何 [资料N] 标记。',
    stage,
    customInstructions,
    `目标岗位：${request.role || '未填写'}`,
    `面试官问题：${request.question}`,
    `最近对话：${request.transcriptContext || '无'}`,
    `候选人简历事实：\n${candidateContext}`,
    `可用资料：\n${evidence}`
  ].join('\n\n')
}

export function mockGroundingLead(request: GenerateAnswerRequest): string {
  const guidance = groundingGuidance(request.groundingLevel)
  return request.language === 'en'
    ? `I would use the ${guidance.label} response strategy. `
    : `我会按照“${guidance.label}”的资料使用边界组织这道题：`
}

function applyMockAnswerLength(text: string, request: GenerateAnswerRequest): string {
  if (request.stage !== 'final') return text
  if (request.answerLength === 'one-line') return text.split(/[。！？\n]/u).filter(Boolean).slice(0, 2).join('。') + '。'
  if (request.answerLength === 'adaptive') return text
  if (request.answerLength === 'deep') return `${text}\n\n具体方案是先确认约束，选择小范围试点，设置可观察的验收条件；比较反馈与风险后再决定是否扩大。以上是通用处理思路，不是新增亲历。`
  if (request.answerLength === 'brief') {
    const points = text.split(/[。！？\n]+/u).map((item) => item.trim()).filter(Boolean).slice(0, 3)
    return points.map((item) => `• ${item}`).join('\n')
  }
  if (request.answerLength === 'standard') return text
  return `${text}\n\n补充说明：我会在正式表达前核对每一项事实和数据，并根据面试官的追问补充最相关的细节。`
}

async function streamMock(window: BrowserWindow, request: GenerateAnswerRequest, signal: AbortSignal, onText: () => void): Promise<void> {
  const citation = request.evidence.length ? '[资料1]' : ''
  const candidateName = request.candidateContext?.name?.trim()
  const candidateFact = request.candidateContext?.facts?.find((fact) => fact.trim())?.replace(/^[^：:]+[：:]\s*/u, '').trim()
  const selfIntroduction = /自我介绍|介绍(?:一下)?(?:自己|你自己)|introduce yourself|tell me about yourself/iu.test(request.question)
  const factualLead = candidateName
    ? `我叫${candidateName}${candidateFact ? `，${candidateFact}` : ''}`
    : candidateFact
      ? `结合我的简历，${candidateFact}`
      : ''
  const genericPrefix = request.groundingLevel >= 7 && !request.evidence.length && !candidateFact
    ? request.language === 'en' ? '[General practice] ' : '【通用参考】'
    : ''
  const chatText = request.language === 'en'
    ? request.stage === 'outline'
      ? '• Acknowledge the interviewer’s point\n• Connect only a verified strength or experience\n• Ask a natural follow-up if appropriate'
      : `Optional expression (verify and say it yourself): I appreciate that context. I would connect it to a real example from my background${citation || ''}, keep the claim specific, and explain how I would work with the team. I would replace anything not supported by my records before saying it.`
    : request.stage === 'outline'
      ? '• 先自然回应对方的交流重点\n• 只连接已核实的简历事实或岗位匹配点\n• 必要时用一个简短追问保持交流'
      : `可选表达（请核实后自行说出）：我理解您提到的这个协作方式。结合我已确认的经历${citation || ''}，我会用一个真实、具体的例子说明自己的做法，并结合这个岗位需要的协作方式来回应；资料没有覆盖的部分，我会先确认后再表达。`
  const baseText = request.interactionMode === 'chat'
    ? genericPrefix + chatText
    : genericPrefix + (request.language === 'en'
    ? request.stage === 'outline'
      ? request.framework === 'star'
        ? '• S — Set the relevant context\n• T — Define my responsibility\n• A — Explain my personal actions\n• R — Close with a measurable result\n• Reflection — Add what I learned'
        : '• Clarify my understanding of the question\n• State my conclusion\n• Support it with a real example\n• Connect the answer to this role\n• Add what I learned'
      : request.framework === 'star'
        ? `S — I would choose the most relevant situation from my actual background${citation}.\nT — I would explain the outcome I personally owned without overstating the team’s work.\nA — I clarified the goal, broke the work into testable steps, aligned the relevant people, and adjusted priorities as new information appeared.\nR — I would state only the result supported by my records, and replace this sentence with the exact metric before using it.\nReflection — The experience improved how I communicate, make trade-offs, and stay focused on outcomes.`
        : `I would answer this with a concrete example from my actual experience${citation}. The goal was to solve a high-priority business problem under a tight timeline. I clarified the expected outcome, broke the work into testable steps, and kept the relevant people aligned on progress and risks. When new information appeared, I adjusted the priorities without losing sight of the main objective. I would state only results that I can verify, then connect what I learned to the needs of this role. That approach helps me communicate, make trade-offs, and stay focused on outcomes.`
    : request.stage === 'outline'
      ? request.framework === 'star'
        ? '• S 情境：交代与问题最相关的背景\n• T 任务：说明自己承担的目标和责任\n• A 行动：突出个人采取的关键行动\n• R 结果：只写可核验的结果或数据\n• 复盘：补充学到什么'
        : '• 先说明对问题的理解\n• 直接给出结论\n• 用真实案例或理由支撑\n• 关联目标岗位\n• 补充复盘与成长'
      : request.framework === 'star'
        ? `S（情境）：我会选择自己真实经历中与问题最相关的场景${citation}。\nT（任务）：我会说明当时由我个人承担的目标和责任，不把团队成果全部归于自己。\nA（行动）：我先明确目标和优先级，把任务拆成可验证的步骤，并持续同步进展与风险。\nR（结果）：这里只陈述资料能够支持的结果；正式使用前，我会替换成自己可以核验的真实数据。\n复盘：这段经历让我更重视目标对齐、及时沟通和过程复盘。`
        : selfIntroduction && factualLead
          ? `${factualLead}${citation}。我会先围绕与目标岗位最相关的经历展开，再说明自己负责的工作、形成的方法和可核验的结果。对于资料没有覆盖的内容，我不会补写成真实经历，而会在面试前补充确认。`
          : `我会先结合自己的实际经历说明${citation}。我的核心做法是先确认目标和约束，再把问题拆成可验证的小步骤，并持续同步进展与风险。遇到变化时，我会基于影响和优先级及时调整，而不是机械执行原计划。结果部分只使用自己能够核验的事实，最后再说明这套方法如何帮助我胜任目标岗位。`)
  const text = applyMockAnswerLength(
    request.stage === 'final' ? `${mockGroundingLead(request)}${baseText}` : baseText,
    request
  )
  for (const part of text.match(/[\s\S]{1,10}/gu) ?? [text]) {
    if (signal.aborted) return
    onText()
    emit(window, { requestId: request.requestId, text: part, done: false })
    await new Promise((resolve) => setTimeout(resolve, 28))
  }
}

async function parseSse(
  response: Response,
  signal: AbortSignal,
  onData: (data: string) => void
): Promise<void> {
  if (!response.ok) throw new Error(`模型请求失败：${response.status} ${await response.text()}`)
  if (!response.body) throw new Error('模型没有返回流式内容')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const dispatch = (event: string): void => {
    const data = event.split(/\r?\n/u).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
    if (data) onData(data.trim())
  }
  while (!signal.aborted) {
    const { value, done } = await reader.read()
    if (done) {
      buffer += decoder.decode()
      if (!signal.aborted && buffer.trim()) dispatch(buffer)
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const events = buffer.split(/\r?\n\r?\n/u)
    buffer = events.pop() ?? ''
    for (const event of events) {
      dispatch(event)
    }
  }
}

async function streamOpenAi(
  window: BrowserWindow,
  provider: ProviderProfile,
  apiKey: string,
  request: GenerateAnswerRequest,
  prepared: PreparedPromptExecution,
  signal: AbortSignal,
  onText: () => void
): Promise<void> {
  const response = await fetch(prepared.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(prepared.body),
    signal
  })
  await parseSse(response, signal, (data) => {
    if (!data || data === '[DONE]') return
    try {
      const parsed = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> }
      recordProviderResponse(prepared.trace, parsed)
      const text = parsed.choices?.[0]?.delta?.content
      if (text) {
        onText()
        emit(window, { requestId: request.requestId, text, done: false })
      }
    } catch {
      // Ignore provider keep-alive events.
    }
  })
}

async function streamAnthropic(
  window: BrowserWindow,
  provider: ProviderProfile,
  apiKey: string,
  request: GenerateAnswerRequest,
  prepared: PreparedPromptExecution,
  signal: AbortSignal,
  onText: () => void
): Promise<void> {
  const response = await fetch(prepared.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify(prepared.body),
    signal
  })
  await parseSse(response, signal, (data) => {
    try {
      const parsed = JSON.parse(data) as { type?: string; delta?: { text?: string } }
      const metadata = parsed as unknown as { message?: Record<string, unknown>; delta?: Record<string, unknown>; usage?: unknown }
      if (metadata.message) recordProviderResponse(prepared.trace, metadata.message, 'anthropic')
      recordProviderResponse(prepared.trace, { ...metadata.delta, usage: metadata.usage }, 'anthropic')
      if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
        onText()
        emit(window, { requestId: request.requestId, text: parsed.delta.text, done: false })
      }
    } catch {
      // Ignore provider keep-alive events.
    }
  })
}

async function streamGemini(
  window: BrowserWindow,
  provider: ProviderProfile,
  apiKey: string,
  request: GenerateAnswerRequest,
  prepared: PreparedPromptExecution,
  signal: AbortSignal,
  onText: () => void
): Promise<void> {
  const response = await fetch(prepared.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(prepared.body),
    signal
  })
  await parseSse(response, signal, (data) => {
    try {
      const parsed = JSON.parse(data) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
      }
      recordProviderResponse(prepared.trace, parsed, 'gemini')
      const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text
      if (text) {
        onText()
        emit(window, { requestId: request.requestId, text, done: false })
      }
    } catch {
      // Ignore provider keep-alive events.
    }
  })
}

async function executeAnswer(
  window: BrowserWindow,
  request: GenerateAnswerRequest,
  source: 'published' | 'draft'
): Promise<void> {
  if (request.stage === 'final' && request.latencyContext?.origin !== 'comparison' && !request.requestId.startsWith('preparation-practice-')) cancelSpeechSupportRepairs()
  const controller = new AbortController()
  activeRequests.set(request.requestId, controller)
  let promptTrace: PromptExecutionTrace | undefined
  let runtimeLatency: RuntimeLatencyTrace | undefined
  let apiKey = ''
  let endpoint = ''

  try {
    const [state, workspace] = await Promise.all([loadState(), loadPromptWorkspace()])
    request = request.preparationRef?.id.startsWith('prepare-') ? await hydrateWorkbenchPreparation(request, state) : await hydrateNaturalPreparation(request, state, workspace)
    request = await hydrateMaterialContext(request, state)
    request = await hydrateSpeakingStyle(request, workspace, source)
    request = hydrateIntentCorrections(request, state)
    const prepared = preparePromptExecution(workspace, state, request, source)
    const provider = prepared.provider
    endpoint = prepared.endpoint
    promptTrace = prepared.trace
    apiKey = provider.kind === 'mock' ? '' : await getSecret(provider.id)
    if (provider.kind !== 'mock' && !apiKey) throw new Error(`请先为 ${provider.name} 配置 API Key`)
    runtimeLatency = beginRuntimeLatencyTrace({ ...request, providerId: provider.id }, provider.model, prepared.trace.assembledAt, Date.now())
    responseTimings.set(request.requestId, runtimeLatency)
    if (responseTimings.size > 500) for (const [id, timing] of responseTimings) {
      if (timing.status !== 'running') { responseTimings.delete(id); break }
    }
    const onText = (): void => {
      if (runtimeLatency && !runtimeLatency.firstTokenAt) runtimeLatency.firstTokenAt = Date.now()
    }
    if (prepared.trace.levelMeaning === 'specificity' || (request.practiceReference && [3, 4].includes(prepared.trace.speechProtocol ?? 0))) {
      const sourceIds = prepared.trace.modules.find((item) => item.id === 'runtime-verified-source-units' && item.included)?.content.match(/^S\d+(?= )/gmu) ?? []
      const practicePolicy = prepared.trace.modules.some((item) => item.id === 'runtime-practice-source-protocol' && item.included) ? { slots: [], allowGeneral: prepared.trace.effectiveAnswerPolicy?.allowKnowledge ?? prepared.trace.supplementPolicy !== 'facts-only', acceptPlainMethods: true } : undefined
      speechStreams.set(request.requestId, { decoder: new SpeechStreamDecoder(request, prepared.trace.supplementPolicy, prepared.trace.speechProtocol, sourceIds, practicePolicy), onSentence: () => { if (runtimeLatency && !runtimeLatency.firstMeaningfulSentenceAt) runtimeLatency.firstMeaningfulSentenceAt = Date.now() } })
    }
    await observeAiTransport((at) => { if (runtimeLatency) runtimeLatency.llmRequestAt = at }, async () => {
    if (provider.kind === 'mock' && prepared.trace.levelMeaning === 'specificity') {
      const content = mockNaturalAnswer(request, prepared.trace.supplementPolicy, prepared.trace.speechProtocol)
      for (let offset = 0; offset < content.length && !controller.signal.aborted; offset += 12) {
        await new Promise((resolve) => setTimeout(resolve, 12))
        onText(); emit(window, { requestId: request.requestId, text: content.slice(offset, offset + 12), done: false })
      }
    }
    else if (provider.kind === 'mock') await streamMock(window, request, controller.signal, onText)
    else if (provider.kind === 'anthropic') await streamAnthropic(window, provider, apiKey, request, prepared, controller.signal, onText)
    else if (provider.kind === 'gemini') await streamGemini(window, provider, apiKey, request, prepared, controller.signal, onText)
    else await streamOpenAi(window, provider, apiKey, request, prepared, controller.signal, onText)
    })
    if (!controller.signal.aborted) {
      if (runtimeLatency.firstTokenAt) {
        const knownBody = speechStreams.get(request.requestId)?.decoder.completeVerifiedBody()
        if (knownBody) emit(window, { requestId: request.requestId, text: knownBody, done: false }, true)
      }
      if (!runtimeLatency.firstTokenAt || (speechStreams.has(request.requestId) && !speechStreams.get(request.requestId)!.decoder.currentAnswer().trim() && !speechStreams.get(request.requestId)!.decoder.currentNeedsInput())) throw new Error(speechStreams.get(request.requestId)?.decoder.failureReason() ?? '模型未返回回答或需要补充的信息，请检查模型配置或重试。')
      runtimeLatency.status = 'completed'
      runtimeLatency.fullResponseAt = Date.now()
      promptTrace = { ...promptTrace, runtimeLatency: { ...runtimeLatency } }
      emit(window, { requestId: request.requestId, text: '', done: true, promptTrace })
      const speech = speechStreams.get(request.requestId)
      if (speech && request.stage === 'final' && !request.requestId.startsWith('preparation-practice-')) {
        const completed = speech.decoder.finish()
        void scheduleSpeechSupportRepair(window, request, provider, promptTrace, completed.answer, completed.support).catch((error) => {
          if (!window.isDestroyed()) window.webContents.send('llm:chunk', { requestId: request.requestId, text: '', done: false,
            supportUpdate: { answerHash: fingerprintContent(completed.answer), configurationRevision: promptTrace!.versionId },
            speechSupport: { ...completed.support, repair: { state: 'failed', requestId: request.requestId, answerHash: fingerprintContent(completed.answer), message: providerErrorMessage(error, { apiKey, endpoint }, '辅助任务未能启动。') } } })
        })
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      const message = providerErrorMessage(error, { apiKey, endpoint }, '生成失败')
      markAiTaskFailure(message)
      if (runtimeLatency) {
        runtimeLatency.status = 'failed'
        runtimeLatency.failedAt = Date.now()
        runtimeLatency.error = message
        if (promptTrace) promptTrace = { ...promptTrace, runtimeLatency: { ...runtimeLatency } }
      }
      emit(window, {
        requestId: request.requestId,
        text: '',
        done: true,
        error: message,
        ...(promptTrace ? { promptTrace } : {})
      })
    }
  } finally {
    if (controller.signal.aborted) {
      markAiTaskFailure('生成已取消；已有回答保留。', true)
      if (runtimeLatency) { runtimeLatency.status = 'cancelled'; runtimeLatency.cancelledAt = Date.now() }
    }
    speechStreams.delete(request.requestId)
    activeRequests.delete(request.requestId)
  }
}

export async function generateAnswer(window: BrowserWindow, request: GenerateAnswerRequest): Promise<void> {
  return executeAnswer(window, request, 'published')
}

export async function generatePromptTest(window: BrowserWindow, input: PromptTestInput): Promise<void> {
  return executeAnswer(window, input.request, input.source)
}

export async function previewPrompt(input: PromptPreviewInput): Promise<PromptExecutionTrace> {
  const [state, workspace] = await Promise.all([loadState(), loadPromptWorkspace()])
  const withPreparation = input.request.preparationRef?.id.startsWith('prepare-') ? await hydrateWorkbenchPreparation(input.request, state) : await hydrateNaturalPreparation(input.request, state, workspace)
  const withMaterials = await hydrateMaterialContext(withPreparation, state)
  const request = hydrateIntentCorrections(await hydrateSpeakingStyle(withMaterials, workspace, input.source), state)
  return preparePromptExecution(workspace, state, request, input.source).trace
}

export function cancelAnswer(requestId: string): void {
  cancelSpeechSupportRepair(requestId)
  activeRequests.get(requestId)?.abort()
  activeRequests.delete(requestId)
}

async function checkedJsonResponse(response: Response, provider: ProviderProfile, apiKey: string): Promise<unknown> {
  if (!response.ok) {
    const detail = providerErrorMessage(await response.text(), { apiKey, endpoint: provider.endpoint }, '', 500)
    const deepSeekHint = provider?.id === 'deepseek' && response.status === 404
      ? '。DeepSeek 官方地址应为 https://api.deepseek.com/chat/completions'
      : ''
    throw new Error(`连接失败：${response.status}${detail ? ` ${detail}` : ''}${deepSeekHint}`)
  }
  return response.json()
}

async function testOpenAi(provider: ProviderProfile, apiKey: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(provider.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: provider.model,
      stream: false,
      temperature: clampTemperature(provider.temperature),
      messages: [{ role: 'user', content: 'Reply only with OK.' }],
      ...openAiTokenLimit(provider, 16),
      ...latencyTuning(provider)
    }),
    signal
  })
  await checkedJsonResponse(response, provider, apiKey)
}

async function testAnthropic(provider: ProviderProfile, apiKey: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(provider.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: provider.model,
      max_tokens: 16,
      temperature: clampTemperature(provider.temperature),
      messages: [{ role: 'user', content: 'Reply only with OK.' }]
    }),
    signal
  })
  await checkedJsonResponse(response, provider, apiKey)
}

async function testGemini(provider: ProviderProfile, apiKey: string, signal: AbortSignal): Promise<void> {
  const endpoint = `${provider.endpoint}/models/${provider.model}:generateContent`
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Reply only with OK.' }] }],
      generationConfig: { temperature: clampTemperature(provider.temperature), maxOutputTokens: 16 }
    }),
    signal
  })
  await checkedJsonResponse(response, provider, apiKey)
}

export async function testProvider(provider: ProviderProfile): Promise<ProviderTestResult> {
  const normalization = normalizeProviderProfile(provider)
  const requestProvider = normalization.provider
  const startedAt = Date.now()
  if (requestProvider.kind === 'mock') return { ok: true, latencyMs: 0, message: '演示模型可用' }
  if (!requestProvider.endpoint.trim() || !requestProvider.model.trim()) {
    return { ok: false, latencyMs: 0, message: '请先填写 API 地址和模型名称' }
  }
  const apiKey = await getSecret(requestProvider.id)
  if (!apiKey) return { ok: false, latencyMs: 0, message: `请先为 ${requestProvider.name} 保存 API Key` }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    if (requestProvider.kind === 'anthropic') await testAnthropic(requestProvider, apiKey, controller.signal)
    else if (requestProvider.kind === 'gemini') await testGemini(requestProvider, apiKey, controller.signal)
    else await testOpenAi(requestProvider, apiKey, controller.signal)
    const latencyMs = Date.now() - startedAt
    const corrected = normalization.changes.length ? `；已自动校正：${normalization.changes.join('；')}` : ''
    return { ok: true, latencyMs, message: `连接成功，测试请求耗时 ${latencyMs} ms${corrected}` }
  } catch (error) {
    const message = controller.signal.aborted
      ? '连接超时（15 秒），请检查网络、接口地址和服务区域'
      : providerErrorMessage(error, { apiKey, endpoint: requestProvider.endpoint }, '模型连接失败')
    return { ok: false, latencyMs: Date.now() - startedAt, message }
  } finally {
    clearTimeout(timeout)
  }
}
import { aiFetch as fetch, markAiTaskFailure, observeAiTransport } from './aiTasks'
