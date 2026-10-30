import type { GenerateAnswerRequest, NaturalAnswerConfiguration } from './types'
import { createSpecificityPrompts, SPEECH_SUPPORT_DELIMITER } from './prompts/naturalAnswerPrompts'
import { spokenFactUnits } from './spokenFacts'
import { sourceQuoteUnits } from './sourceQuote'
import { sourceQuotePolicy } from './sourceQuoteProtocol'
import { buildSpokenTaskContract } from './spokenTask'

/** Deterministic demo of the transport, not proof of real-model semantics/quality. */
export function mockNaturalAnswer(request: GenerateAnswerRequest, policy?: NaturalAnswerConfiguration['supplementPolicy'], protocol?: 1 | 2 | 3 | 4): string {
  if (protocol === 3 || protocol === 4) {
    const units = (protocol === 4 ? spokenFactUnits(request) : sourceQuoteUnits(request)).units, unit = units[0], selected = sourceQuotePolicy(request, policy ?? 'facts-only')
    if (protocol === 4) {
      const contract = buildSpokenTaskContract(request, policy ?? 'facts-only', units)
      if (contract.introduction) {
        const plan = contract.introduction
        const ids = [...plan.identityFactIds, ...(plan.wantsExperience ? [...(plan.events[0]?.factIds.slice(0, 2) ?? []), ...(!plan.events.length ? plan.unscopedFactIds.slice(0, 2) : [])] : [])]
        const body = ids.map(id => `<<<F:${id}>>>`).join('') + (plan.wantsConnection ? '<<<G>>>我理解这个岗位需要把问题说清楚，再用事实核对判断。\n' : '')
        return body + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '演示自我介绍的来源与段落组成', questionQuote: request.question.slice(0, 100) } })
      }
      if (contract.firstStepOnly || contract.parts.length > 1) {
        const gaps: string[] = []
        const body = contract.firstStepOnly ? '<<<P:action>>>我会先收集最近一轮的返工记录，按同一口径核对。\n' : contract.parts.map(part => {
          const fact = units.find(item => part.factIds.includes(item.id))
          if (part.firstStepOnly) return `<<<T:${part.id}>>><<<P:action>>>我会先核对现有记录，按同一口径分类。\n`
          if (part.allowGeneral) return `<<<T:${part.id}>>><<<G>>>我的理解是先明确判断依据，才能讨论当前问题。\n`
          if (fact) return `<<<T:${part.id}>>><<<F:${fact.id}>>>\n`
          gaps.push(`第${part.id.slice(1)}部分缺少所问的真实资料。`); return ''
        }).join('')
        return body + (gaps.length ? `<<<SPARKCUE_NEEDS_INPUT_V1>>>${gaps.join('；')}\n` : '') + (request.stage === 'outline' ? '' : SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '演示逐部分输出与来源关联', questionQuote: request.question.slice(0, 100) } }))
      }
    }
    const method = request.language === 'en' ? 'I would validate one small step and adjust the next action using the result.' : '我会先用一个小步骤验证，再根据结果调整下一步。'
    const body = `${unit ? `<<<F:${unit.id}>>>\n` : ''}${selected.slots.map((slot) => `<<<P:${slot}>>>${method}\n`).join('')}`
    const needsInput = body ? [] : ['请补充与本轮问题相关的真实信息。']
    const output = body || `<<<SPARKCUE_NEEDS_INPUT_V1>>>\n${needsInput[0]}\n`
    return output + (request.stage === 'outline' ? '' : SPEECH_SUPPORT_DELIMITER + JSON.stringify({ citations: [], supplements: selected.slots.length ? [{ text: method, kind: 'method', basis: 'general', anchor: '', reason: '演示通用未来方案，不代表真实模型质量' }] : [], needsInput, intent: { act: 'question', focus: '演示来源校验流程', questionQuote: request.question.slice(0, 100) } }))
  }
  if (request.stage === 'outline') return request.language === 'en' ? '• Answer the main point\n• Connect a relevant fact\n• Explain one action' : '• 直接回应重点\n• 连接一项相关事实\n• 补充一个关键行动'
  const anchor = request.candidateContext?.facts.find((fact) => fact.replace(/\s/gu, '').length >= 6)
  const name = request.candidateContext?.name?.trim()
  const focus = createSpecificityPrompts()[request.groundingLevel].name
  const body = request.language === 'en'
    ? `${name ? `I'm ${name}. ` : ''}${anchor ? `The relevant background is: ${anchor}. ` : 'I would start by clarifying the actual goal. '}I would make the priority explicit, test a small step, and use the feedback to decide what to change next.`
    : `${name && /自我介绍|介绍.{0,3}自己/u.test(request.question) ? `我叫${name}。` : ''}${anchor ? `和这个问题最相关的是，${anchor.replace(/^(?:项目经历|工作经历|个人概况)[：:]?/u, '')}。` : '我的思路是先把目标和现在的限制说清楚。'}\n\n我会先选一个最需要解决的点，用一个小步骤验证，再根据反馈调整。${request.answerLength === 'brief' ? '' : `这次我会把重点放在${focus}，不把所有方向都铺开。`}`
  const method = request.language === 'en' ? 'I would make the priority explicit, test a small step, and use the feedback to decide what to change next.' : '我会先选一个最需要解决的点，用一个小步骤验证，再根据反馈调整。'
  const needsInput = policy === 'facts-only' && !anchor ? ['请补充与本轮问题相关的真实信息。'] : []
  const output = policy === 'facts-only' ? anchor ?? `<<<SPARKCUE_NEEDS_INPUT_V1>>>\n${needsInput[0]}` : body
  return output + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ citations: request.evidence.length ? [1] : [], supplements: policy === 'facts-only' ? [] : [{ text: method, kind: 'method', basis: 'general', anchor: '', reason: '本地演示的通用方案' }], needsInput, intent: { act: request.interactionMode === 'chat' ? 'chat' : 'question', focus: '演示当前问题的回答流程', questionQuote: request.question.slice(0, 100) } })
}
