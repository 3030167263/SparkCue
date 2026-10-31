import { hasUnsourcedPersonalClaim, type SourceQuoteUnit } from './sourceQuote'
import { matchesSpokenFact } from './spokenFacts'
import type { EffectiveAnswerPolicy } from './answerPolicy'
import type { SourceQuoteCheck, SourceQuotePolicy } from './sourceQuoteStream'
import { implicitPersonalContinuation, incompleteSpokenClause } from './spokenGrammar'
import { explicitLaterStep, type SpokenTaskContract, type SpokenTaskPart } from './spokenTask'
import { namesSpokenEvent } from './spokenEvents'
import { knownQuantityFact, requestsQuantityOnly, quantityOnlyDirective } from './knownQuantity'
import { SpokenFactComposer, spokenPresentationLead, type SpokenPresentationLead } from './spokenFactComposition'
import { inspectSpokenPerspective, requiresEventOutcomeSource } from './spokenPerspective'
import { hasSimpleActorAction, spokenFactSyntax } from './spokenFactSyntax'
import { spokenIntroductionCoverage } from './spokenIntroduction'
import { CHAT_ACKNOWLEDGEMENT_MESSAGE, CHAT_FACTS_ONLY_MESSAGE, isBareAgreement, type SpokenDeliveryIssue } from './spokenDelivery'
import { SOURCE_PLAN_SLOTS } from './sourceQuoteProtocol'
import type { SpokenPlanCoverage } from './spokenPlanCoverage'

const NEEDS = '<<<SPARKCUE_NEEDS_INPUT_V1>>>'
const SUPPORT = '<<<SPARKCUE_SUPPORT_V1>>>'
const META = /根据你的|建议你|你可以(?:这样|先|从)|候选人(?:应|可|需要)|资料(?:不足|没有|未)|(?:你的|用户的)简历|简历(?:里|中|原文)(?:没有|未|包含|显示|写)|需要(?:你|用户)补充|以下是.*(?:回答|建议)|满分参考|口述正文|来源校验|\[第\s*\d+\s*页\]|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]+/iu
const STRUCTURE = /^(?:#{1,6}\s|```|\{\s*"|(?:答题思路|参考回答|正文|结论|分析|依据)[：:])/u
const IMPLICIT_PERSONAL = /^(?:(?:当时|以前|此前|过去|曾经|去年|前年|最终|随后)[，,\s]*)?(?:负责|参与|主导|带领|累计提交|调研|访谈)(?:了|过|用户|项目|团队)|^(?:(?:因此|最终|随后|后来)[，,\s]*)?(?:完成|提升|实现|增长|减少|降低|优化)(?:了|过)|^(?:未|没|没有)(?:做过|负责|参与|经验|经历)/u
const ABILITY_CLAIM = /我会(?:说)?(?:Python|JavaScript|Java|SQL|C\+\+|英语|日语|法语|德语)(?:[，,。.!？?；;\s]|和|及|与|$)|我会(?:\d+|[一二三四五六七八九十两几]+)(?:种|门|项)/iu

/** Checked speech is emitted per sentence, independent of auxiliary JSON and
 * model marker compliance. Personal assertions still need a local source. */
export class SpokenAnswerStream {
  private buffer = ''
  private passthrough = false
  private mode = 'plain'
  private used = new Map<string, SourceQuoteUnit>()
  private rejected: SourceQuoteCheck['rejected'] = []
  private methods: NonNullable<SourceQuoteCheck['methods']> = []
  private suppressed: SourceQuoteUnit[] = []
  private transition = ''
  private afterFact = false
  private partId?: string
  private invalidPart = false
  private selectedParts = new Set<string>()
  private receipts = new Map<string, { facts: number; statements: number }>()
  private partFacts = new Map<string, Set<string>>()
  private decisionReferences = new Map<string, { eventId: string; actor: string } | null>()
  private lockedReferenceParts = new Set<string>()
  private acceptedPlanSlots = new Map<string, Set<string>>()
  private rejectedPlanSlots = new Map<string, Set<string>>()
  private untaggedPlanParts = new Set<string>()
  private seenPlanParts = new Set<string>()
  private unassigned = 0
  private factOccurrences = new Set<string>()
  private slot?: string
  private closedFirstParts = new Set<string>()
  private clarifiedParts = new Set<string>()
  private composer = new SpokenFactComposer()
  private presentationLead?: SpokenPresentationLead
  private quantity?: ReturnType<typeof knownQuantityFact>
  private projections: NonNullable<SourceQuoteCheck['factProjections']> = []
  constructor(private units: SourceQuoteUnit[], private policy: SourceQuotePolicy, private effective: EffectiveAnswerPolicy, private contract: SpokenTaskContract) {
    if (effective.kind === 'personal-fact' && !effective.mixed && contract.parts.length === 1 && requestsQuantityOnly(effective.question)) this.quantity = knownQuantityFact(effective.question, units)
  }
  push(text: string): string { this.buffer += text; return this.drain(false) }
  finish(): string {
    const tail = this.drain(true)
    this.discardPresentationLead()
    return tail + this.composer.close()
  }
  recoverKnownQuantity(): { text: string; factId: string; sourceId: string } | undefined {
    if (this.effective.kind !== 'personal-fact' || this.effective.mixed || this.contract.parts.length !== 1) return
    const known = knownQuantityFact(this.effective.question, this.units)
    if (!known) return
    this.transition = ''
    const text = this.fact(known.unit, quantityOnlyDirective(this.effective.question) === false ? known.unit.text : known.text) + this.composer.close()
    return text ? { text, factId: known.unit.id, sourceId: known.unit.sourceId } : undefined
  }
  check(): SourceQuoteCheck {
    const parts = this.contract.parts.map(part => {
      const receipt = this.receipts.get(part.id) ?? { facts: 0, statements: 0 }
      const expectsExplanation = ['concept', 'opinion', 'scenario', 'chat'].includes(part.kind)
      const received = expectsExplanation ? receipt.statements > 0 : receipt.facts + receipt.statements > 0
      const decisionReference = this.decisionReferences.get(part.id)
      return { id: part.id, status: this.clarifiedParts.has(part.id) ? 'clarification' as const : received ? 'received' as const : this.selectedParts.has(part.id) ? 'empty' as const : 'unassigned' as const, ...receipt, ...(decisionReference ? { decisionReference } : {}) }
    })
    const factCompositions = this.composer.composed()
    const planCoverage: SpokenPlanCoverage[] = this.contract.parts.filter(part => ['scenario', 'concept'].includes(part.kind) && !part.firstStepOnly && part.planSlots.length && !this.clarifiedParts.has(part.id)).map(part => ({ partId: part.id, slots: part.planSlots.map(id => ({ id,
      description: part.planDescriptions?.[id] ?? SOURCE_PLAN_SLOTS[this.effective.level].find(([name]) => name === id)?.[1] ?? id,
      status: this.rejectedPlanSlots.get(part.id)?.has(id) ? 'blocked' : this.acceptedPlanSlots.get(part.id)?.has(id) ? 'received' : this.untaggedPlanParts.has(part.id) || !this.seenPlanParts.has(part.id) ? 'unverified' : 'missing' })) }))
    const deliveryIssues: SpokenDeliveryIssue[] = []
    if (this.effective.kind === 'chat' && !this.clarifiedParts.size) {
      if (this.methods.length > 0 && this.methods.every(item => isBareAgreement(item.text))) deliveryIssues.push({ code: 'chat-acknowledgement-only', message: CHAT_ACKNOWLEDGEMENT_MESSAGE })
      else if (!this.methods.length && this.used.size > 0) deliveryIssues.push({ code: 'chat-facts-only', message: CHAT_FACTS_ONLY_MESSAGE })
    }
    return { used: [...this.used.values()], rejected: this.rejected, methods: this.methods, suppressed: this.suppressed,
      ...(planCoverage.length ? { planCoverage } : {}),
      ...(deliveryIssues.length ? { deliveryIssues } : {}),
      ...(factCompositions.length ? { factCompositions } : {}),
      ...(this.projections.length ? { factProjections: this.projections } : {}),
      ...(this.contract.introduction ? { introduction: spokenIntroductionCoverage(this.contract.introduction, [...this.used.values()], this.methods.filter(item => !isBareAgreement(item.text)).length) } : {}),
      missingSlots: this.contract.parts.filter(part => part.firstStepOnly && !this.receipts.get(part.id)?.statements && !this.clarifiedParts.has(part.id) && (this.contract.firstStepOnly || this.selectedParts.has(part.id))).map(part => this.contract.parts.length === 1 ? 'action' : `${part.id}:action`),
      ...(this.contract.firstStepOnly || this.contract.parts.length > 1 ? { taskCoverage: { contract: this.contract, parts, unassignedStatements: this.unassigned } } : {}) }
  }
  private reject(text: string, reason: string, category?: 'scope'): void {
    const part = this.currentPart()
    if (part && this.mode === 'P' && this.slot && part.planSlots.includes(this.slot)) { const slots = this.rejectedPlanSlots.get(part.id) ?? new Set<string>(); slots.add(this.slot); this.rejectedPlanSlots.set(part.id, slots) }
    if (this.rejected.length < 12) this.rejected.push({ text: text.slice(0, 240), reason, ...(category ? { category } : {}) })
  }
  private currentPart(): SpokenTaskPart | undefined { return this.contract.parts.find(part => part.id === (this.partId ?? (this.contract.parts.length === 1 ? this.contract.parts[0].id : undefined))) }
  private allowsFact(part: SpokenTaskPart | undefined, unit: SourceQuoteUnit): boolean {
    if (!part) return true
    if (!part.factIds.includes(unit.id) || this.lockedReferenceParts.has(part.id)) return false
    if (!part.decisionReferencePartId) return true
    const reference = this.decisionReferences.get(part.id)
    if (!reference || unit.eventScope?.id !== reference.eventId) return false
    const syntax = spokenFactSyntax(unit)
    return syntax?.kind === 'own-action' || syntax?.kind === 'decision' && syntax.actor === reference.actor || hasSimpleActorAction(unit, reference.actor)
  }
  private bindDecision(part: SpokenTaskPart): void {
    if (!part.decisionReferencePartId || this.decisionReferences.has(part.id)) return
    this.lockedReferenceParts.add(part.decisionReferencePartId)
    const decisions = this.units.flatMap(unit => {
      const syntax = spokenFactSyntax(unit)
      return this.partFacts.get(part.decisionReferencePartId!)?.has(unit.id) && unit.eventScope && syntax?.kind === 'decision' ? [{ eventId: unit.eventScope.id, actor: syntax.actor }] : []
    })
    const unique = new Map(decisions.map(item => [JSON.stringify(item), item]))
    this.decisionReferences.set(part.id, unique.size === 1 ? [...unique.values()][0] : null)
  }
  private record(kind: 'facts' | 'statements'): void {
    const part = this.currentPart()
    if (!part) { this.unassigned++; return }
    const receipt = this.receipts.get(part.id) ?? { facts: 0, statements: 0 }
    receipt[kind]++; this.receipts.set(part.id, receipt)
  }
  private closeFirstBlock(): void { const part = this.currentPart(); if (part?.firstStepOnly && this.receipts.get(part.id)?.statements) this.closedFirstParts.add(part.id) }
  private discardPresentationLead(unit?: SourceQuoteUnit): void {
    const lead = this.presentationLead
    this.presentationLead = undefined
    if (lead && (!unit || lead.eventIds && !lead.eventIds.includes(unit.eventScope?.id ?? ''))) this.reject(lead.text, '这个前导片段没有同一事件的完整事实承接，未单独显示为句子。', 'scope')
  }
  private fact(unit: SourceQuoteUnit, displayText = unit.text): string {
    const part = this.currentPart()
    if (this.invalidPart || part?.firstStepOnly || (part && (this.clarifiedParts.has(part.id) || !this.allowsFact(part, unit)))) { this.reject(unit.text, '这条事实不属于本轮指定的回答范围，未移入当前部分。', 'scope'); return '' }
    if (this.quantity) {
      if (unit.id !== this.quantity.unit.id) { this.reject(unit.text, '本轮只问唯一的原文数量，未追加其他事实。', 'scope'); return '' }
      displayText = this.quantity.text
    }
    const occurrence = `${part?.id ?? 'unassigned'}:${unit.text}`
    if (this.factOccurrences.has(occurrence)) return ''
    if (!this.used.has(unit.id) && this.used.size >= (this.policy.maxFacts ?? 64)) { this.suppressed.push(unit); return '' }
    this.factOccurrences.add(occurrence)
    this.used.set(unit.id, unit)
    if (part) { const facts = this.partFacts.get(part.id) ?? new Set<string>(); facts.add(unit.id); this.partFacts.set(part.id, facts) }
    if (displayText !== unit.text) this.projections.push({ kind: 'literal-quantity', factId: unit.id, sourceId: unit.sourceId, text: displayText })
    this.afterFact = true
    this.record('facts')
    this.discardPresentationLead(unit)
    const prefix = this.takeTransition()
    if (displayText !== unit.text) return this.composer.close() + prefix + displayText + (/[。！？!?]$/u.test(displayText) ? '' : '。') + '\n'
    return this.composer.write(unit, part?.id ?? 'unassigned', prefix)
  }
  private takeTransition(): string {
    const prefix = this.transition; this.transition = ''
    const connector = prefix.replace(/[。！？!?，,]+$/u, '')
    return connector ? connector + (/^(?:也|还|并)$/u.test(connector) ? '' : '，') : ''
  }
  private deliver(text: string): string {
    this.discardPresentationLead()
    return this.composer.close() + this.takeTransition() + text + (/[。！？!?]$/u.test(text) ? '' : '。') + '\n'
  }
  private speech(raw: string): string {
    const text = raw.trim().replace(/^[，,；;：:]+/u, '')
      .replace(/\*\*([^*\n]+)\*\*/gu, '$1')
      .replace(/^(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)/u, '')
      .replace(/^(?:核心判断|观点|结论|参考回答|回答|正文)[：:]\s*/u, '')
    if (!text || /^[。！？!?，,；;：:\s]+$/u.test(text)) return ''
    if (META.test(text) || STRUCTURE.test(text)) { this.reject(text, '这是资料说明或操作提示，已移到辅助区，不作为口述正文。'); return '' }
    if (this.invalidPart || this.mode === 'blocked') { this.reject(text, '段落标记不属于本轮指定范围，已保留其他有效部分。', 'scope'); return '' }
    const lead = spokenPresentationLead(text, this.units)
    if (lead) { this.discardPresentationLead(); this.presentationLead = lead; return '' }
    const part = this.currentPart()
    if (part && this.clarifiedParts.has(part.id) && this.mode !== 'C') { this.reject(text, '当前部分已请求澄清，未继续猜测对象或经过。', 'scope'); return '' }
    if (part?.firstStepOnly && this.mode !== 'C' && (this.mode !== 'P' || this.slot !== 'action' || this.closedFirstParts.has(part.id) || explicitLaterStep(text, Boolean(this.receipts.get(part.id)?.statements)))) { this.reject(text, '当前部分只要求第一步；这段超出指定范围或未关联第一步，未进入正文。', 'scope'); return '' }
    const exacts = this.units.filter(unit => matchesSpokenFact(text, unit))
    const eligibleExacts = exacts.filter(unit => this.allowsFact(part, unit))
    if (new Set(eligibleExacts.map(unit => unit.text)).size > 1) { this.reject(text, '这段行动对应多段来源事件，未默认选择其中一段。请明确事件或使用本轮事实编号。', 'scope'); return '' }
    const exact = eligibleExacts[0] ?? exacts[0]
    if (exact) return this.fact(exact)
    if (this.quantity && text.replace(/[。！？!?\s]+$/gu, '') === this.quantity.text) return this.fact(this.quantity.unit)
    // A verified role establishes this sentence's actor and event. Its omitted
    // first-person action can be resolved only against that same source event.
    const roleClauses = text.split(/[，,；;]/u).map(clause => clause.trim()).filter(Boolean)
    const roleContext = (unit: SourceQuoteUnit) => this.allowsFact(part, unit) || Boolean(unit.eventScope && this.units.some(action => action.eventScope?.id === unit.eventScope!.id && this.allowsFact(part, action) && spokenFactSyntax(action)?.kind === 'own-action'))
    const roleCount = [1, 2].find(count => roleClauses.length > count && this.units.some(unit => spokenFactSyntax(unit)?.kind === 'candidate-role' && matchesSpokenFact(roleClauses.slice(0, count).join('，'), unit) && roleContext(unit)))
    const role = roleCount ? this.units.find(unit => spokenFactSyntax(unit)?.kind === 'candidate-role' && matchesSpokenFact(roleClauses.slice(0, roleCount).join('，'), unit) && roleContext(unit)) : undefined
    if (role) {
      let output = this.allowsFact(part, role) ? this.fact(role) : '', pending: string[] = []
      const flush = () => {
        if (!pending.length) return
        const remaining = pending.join('，'); pending = []
        // Keep an explicit current view/future condition with its main clause.
        // Re-enter the normal personal-claim and task checks; no blanket pass.
        if (/^(?:如果|假设|假如|我(?:会|可以|愿意|认为|觉得|同意|认同)|我的(?:理解|看法|判断))/u.test(remaining)) output += this.speech(remaining)
        else this.reject(remaining, '这段角色后的行动未对应同一事件的本人原文，未补成个人经历。')
      }
      for (const clause of roleClauses.slice(roleCount)) {
        const eligible = this.units.filter(unit => unit.eventScope?.id === role.eventScope?.id && (this.allowsFact(part, unit)))
        const fact = eligible.find(unit => matchesSpokenFact(clause, unit) || spokenFactSyntax(unit)?.kind === 'own-action' && !/^(?:我|我们|本人|团队|经理|主管|他|她)/u.test(clause) && matchesSpokenFact(`我${clause}`, unit))
        if (fact) { flush(); output += this.fact(fact) }
        else pending.push(clause)
      }
      flush()
      return output
    }
    // Keep an explicit project prefix attached to its action clauses. Dropping
    // a rejected prefix must not silently relocate the action to another event.
    const event = text.match(/^(?:我|本人)?在([^，,。；;]{1,80}项目)(?:中|里|上)?[，,](.+)$/u)
    const eventClauses = event?.[2].split(/[，,；;]/u).map(clause => clause.trim()).filter(Boolean)
    if (event && eventClauses && (hasUnsourcedPersonalClaim(text) || eventClauses.some(clause => this.units.some(unit => matchesSpokenFact(clause, unit))))) {
      const eligible = this.units.filter(unit => unit.eventScope && namesSpokenEvent(event[1], unit.eventScope) && (this.allowsFact(part, unit)))
      if (!eligible.length) { this.reject(text, '这段个人行动没有对应本轮可用的原文事件，未将其转移到其他项目。', 'scope'); return '' }
      return eventClauses.map(clause => {
        const unit = eligible.find(item => matchesSpokenFact(clause, item))
        if (unit) return this.fact(unit)
        this.reject(clause, '这段内容未对应所述事件中的已确认行动，已保留其他有效原文。')
        return ''
      }).join('')
    }
    if (incompleteSpokenClause(text, this.effective.question)) { this.reject(text, '这段文字没有完整主句，未把残片补成口述句。'); return '' }
    // A natural sentence may combine several independently sourced clauses.
    // Verify each clause using bounded grammar equivalences. Never approve a
    // whole sentence by overlap, similarity or a shared number.
    const clauses = text.split(/[，,；;]/u).map(part => part.trim()).filter(Boolean)
    if (clauses.length > 1 && clauses.some(part => this.units.some(unit => matchesSpokenFact(part, unit)))) {
      // A fact boundary must not turn every remaining comma into a full stop.
      // Preserve adjacent conditions and their main clauses as one statement.
      let output = '', pending: string[] = []
      const flush = () => { if (pending.length) { output += this.speech(pending.join('，')); pending = [] } }
      for (const clause of clauses) {
        if (this.units.some(unit => matchesSpokenFact(clause, unit))) { flush(); output += this.speech(clause) }
        else pending.push(clause)
      }
      flush(); return output
    }
    if (/^(?:当时|那时|以前|过去|曾经|平时|一直|每次|经常)[，,\s]*(?:的)?我(?:更|比较)?(?:关注|关心|看重|在意|倾向)/u.test(text)) { this.reject(text, '过去的偏好或习惯没有对应本人来源，未当作当前观点放行。'); return '' }
    const perspective = inspectSpokenPerspective(text, this.mode === 'P' || part?.kind === 'scenario' ? 'prospective' : 'current')
    if (requiresEventOutcomeSource(text, this.units.flatMap(unit => unit.eventScope ? [unit.eventScope] : []), Boolean(this.contract.introduction || part?.kind === 'experience'))) { this.reject(text, '这段项目或人物结果没有对应原文；省略本人主语也不能补写经历或成果。'); return '' }
    const candidate = this.units.find(unit => unit.sourceId === 'candidate-name')?.quote
    const embeddedPersonal = /我(?:对|把)(?:自己|本人).{0,50}(?:负责|参与|主导|带领|完成|做过|管理|提供)/u.test(text)
    if (perspective.requiresPersonalSource || embeddedPersonal || IMPLICIT_PERSONAL.test(text) || implicitPersonalContinuation(text, this.afterFact) || ABILITY_CLAIM.test(text) || Boolean(candidate && text.includes(candidate))) { this.reject(text, '个人断言无法对应本次口述事实；保留其他有效内容。'); return '' }
    const clarification = this.mode === 'C'
    if (clarification && (text.length > 80 || !/[？?]$/u.test(text))) { this.reject(text, '澄清应为一个简短问题。'); return '' }
    if (clarification && part) this.clarifiedParts.add(part.id)
    const transition = /^(?:您好|你好|谢谢|具体来说|另外|同时|接下来|这部分|再说|我的理解是|也|还|并)[。！!]?$/u.test(text)
    if (transition) { this.transition = text; return '' }
    if (!clarification && !transition && !this.effective.allowKnowledge && !this.effective.allowMethods) { this.reject(text, '本轮未开启通用知识或方法推演。'); return '' }
    if (!clarification && this.currentPart() && !this.currentPart()!.allowGeneral) { this.reject(text, '当前部分问的是本人过去事实，不能用未来方法或通用解释代替。', 'scope'); return '' }
    if (!transition && !clarification) {
      this.methods.push({ slot: this.slot ?? 'general', text }); this.record('statements')
      if (part && !isBareAgreement(text)) {
        if (this.mode === 'P' && this.slot && part.planSlots.includes(this.slot)) { const slots = this.acceptedPlanSlots.get(part.id) ?? new Set<string>(); slots.add(this.slot); this.acceptedPlanSlots.set(part.id, slots) }
        else this.untaggedPlanParts.add(part.id)
      }
    }
    this.afterFact = false
    return this.deliver(text)
  }
  private drain(final: boolean): string {
    let output = ''
    while (this.buffer) {
      if (this.passthrough) { output += this.buffer; this.buffer = ''; break }
      const whitespace = this.buffer.match(/^\s+/u)?.[0] ?? ''
      if (whitespace.includes('\n')) this.closeFirstBlock()
      this.buffer = this.buffer.slice(whitespace.length)
      if (!this.buffer) break
      if (this.buffer.startsWith(NEEDS) || this.buffer.startsWith(SUPPORT)) { this.discardPresentationLead(); output += this.composer.close(); this.passthrough = true; continue }
      if (this.buffer.startsWith('<<<')) {
        const end = this.buffer.indexOf('>>>')
        if (end < 0 && !final && this.buffer.length < 100) break
        const token = end < 0 ? this.buffer : this.buffer.slice(0, end + 3)
        this.buffer = this.buffer.slice(token.length)
        this.closeFirstBlock()
        const task = token.match(/^<<<T:(q\d+)>>>$/u)
        if (task) {
          this.discardPresentationLead(); output += this.composer.close()
          this.invalidPart = !this.contract.parts.some(part => part.id === task[1])
          if (this.invalidPart) this.reject(token, '这个问题编号不在本轮要求中。', 'scope')
          else { this.partId = task[1]; this.selectedParts.add(task[1]); this.bindDecision(this.currentPart()!) }
          this.mode = 'plain'; this.slot = undefined; this.transition = ''; this.afterFact = false; continue
        }
        const fact = token.match(/^<<<F:(S\d+)>>>$/u)
        if (fact) {
          const unit = this.units.find(item => item.id === fact[1])
          if (unit) output += this.fact(unit)
          else this.reject(token, '片段编号不在本次发送的资料中。')
          this.mode = 'plain'; this.slot = undefined; continue
        }
        const mode = token.match(/^<<<([GPC])(?::([a-z-]+))?>>>$/u)
        if (mode) {
          this.mode = mode[1]; this.slot = mode[1] === 'P' ? mode[2] : undefined
          const slots = this.currentPart()?.planSlots ?? this.policy.slots
          if (mode[1] === 'P' && slots.length && !slots.includes(mode[2] ?? '')) {
            if (this.currentPart()?.kind === 'concept') this.slot = undefined // Legacy explanatory markers remain natural, unverified prose.
            else this.mode = 'blocked'
          }
          if (this.mode === 'P' && this.currentPart() && this.slot && slots.includes(this.slot)) this.seenPlanParts.add(this.currentPart()!.id)
          if (this.currentPart()?.firstStepOnly && this.mode === 'P' && this.slot === 'action') this.selectedParts.add(this.currentPart()!.id)
        }
        else this.reject(token, '未识别的格式标记；没有把标记显示成答案。')
        continue
      }
      // A single '<' may be the first byte of a marker in the next packet.
      if (!final && /^(?:<|<<)$/u.test(this.buffer)) break
      const marker = this.buffer.indexOf('<<<')
      const sentence = this.buffer.search(/[。！？!?\n]|\.(?=[\sA-Za-z\u4e00-\u9fff])/u)
      const comma = this.buffer.search(/[，,；;]/u)
      // A complete, already-sourced clause need not wait for the rest of a
      // long sentence. Unverified knowledge/conditions still wait for a full
      // sentence, so this optimization does not release partial assertions.
      const sourcedClause = comma >= 0 && this.units.some(unit => spokenFactSyntax(unit)?.kind !== 'candidate-role' && matchesSpokenFact(this.buffer.slice(0, comma), unit)) ? comma + 1 : -1
      const boundaries = [marker, sentence < 0 ? -1 : sentence + 1, sourcedClause].filter(index => index >= 0)
      if (!boundaries.length && !final && this.buffer.length < 1200) break
      const end = boundaries.length ? Math.min(...boundaries) : this.buffer.length
      if (!end) break
      const piece = this.buffer.slice(0, end)
      output += this.speech(piece)
      if (piece.includes('\n')) this.closeFirstBlock()
      this.buffer = this.buffer.slice(end)
    }
    return output
  }
}
