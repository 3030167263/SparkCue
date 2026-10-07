import { jdSectionLines } from './preparationAnalysis'
import type {
  CapabilityCard,
  CapabilityFact,
  DocumentSessionSnapshot,
  EvidenceStrength,
  InterviewProject,
  JobCapability,
  JobCapabilityImportance,
  JobCapabilityLink,
  JobCapabilitySourceLevel,
  SourceAnchor
} from './types'

export const GENERAL_JOB_CAPABILITIES = [
  '求职动机与岗位匹配',
  '专业能力',
  '问题分析与解决',
  '执行与结果',
  '沟通协作',
  '主动性与责任感',
  '学习与适应',
  '经历风险与真实性核验'
] as const

type SectionLine = { text: string; start: number }
type CapabilitySeed = { name: string; sourceLevel: JobCapabilitySourceLevel; importance: JobCapabilityImportance; line?: SectionLine }

const SOURCE_LABELS: Record<JobCapabilitySourceLevel, string> = {
  'jd-explicit': 'JD 明确要求',
  'jd-inferred': '根据职责推断',
  'general-framework': '通用岗位能力框架'
}

function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function anchor(document: DocumentSessionSnapshot, line: SectionLine): SourceAnchor {
  const exactStart = document.content.indexOf(line.text, Math.max(0, line.start - 8))
  const start = exactStart >= 0 ? exactStart : document.content.indexOf(line.text)
  const page = [...document.content.slice(0, Math.max(0, start)).matchAll(/\[第\s*(\d+)\s*页\]/gu)].at(-1)?.[1]
  return {
    documentId: document.id,
    documentRootId: document.rootId,
    documentName: document.name,
    documentVersion: document.version,
    contentHash: document.contentHash,
    ...(page ? { page: Number(page) } : {}),
    range: { start, end: start + line.text.length },
    quote: line.text
  }
}

function explicitName(text: string): string {
  if (/AI\s*产品|企业软件/u.test(text)) return 'AI 产品或企业软件经验'
  if (/用户研究|需求拆解|方案设计/u.test(text)) return '用户研究与需求方案设计'
  if (/跨团队|项目推进|个人角色/u.test(text)) return '跨团队项目推进'
  if (/RAG|Prompt|Agent/iu.test(text)) return '大模型应用方法'
  if (/数据分析|指标/u.test(text)) return '数据分析与指标验证'
  return text.replace(/[。；;]$/u, '').slice(0, 30)
}

function inferredName(text: string): string {
  if (/路线规划|原型设计|版本交付/u.test(text)) return '产品规划与版本交付'
  if (/用户反馈|灰度发布|团队协作/u.test(text)) return '用户反馈闭环与跨团队协同'
  if (/效果评测|风险监控|人工兜底/u.test(text)) return 'AI 质量评测与风险兜底'
  if (/失败案例|多轮对话|知识检索|异常恢复/u.test(text)) return '复杂问题归因与对话恢复'
  return `职责推断：${text.replace(/[。；;]$/u, '').slice(0, 24)}`
}

function seeds(document: DocumentSessionSnapshot): CapabilitySeed[] {
  const explicit = jdSectionLines(document, 'requirements')
    .map((line) => ({ name: explicitName(line.text), sourceLevel: 'jd-explicit' as const, importance: 'high' as const, line }))
  const inferred = jdSectionLines(document, 'responsibilities')
    .map((line) => ({ name: inferredName(line.text), sourceLevel: 'jd-inferred' as const, importance: 'medium' as const, line }))
  const general = GENERAL_JOB_CAPABILITIES.map((name) => ({ name, sourceLevel: 'general-framework' as const, importance: 'low' as const }))
  const seen = new Set<string>()
  return [...explicit, ...inferred, ...general].filter((seed) => {
    const key = `${seed.sourceLevel}|${seed.name}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function semanticTags(value: string): string[] {
  const rules: Array<[RegExp, string]> = [
    [/用户研究|用户反馈|访谈/u, 'user-research'],
    [/需求|意图|产品方案|原型/u, 'requirements'],
    [/跨团队|协作|团队|推进|交付|沟通/u, 'collaboration'],
    [/RAG|Prompt|Agent|大模型|知识检索/iu, 'llm'],
    [/数据|指标|评测|质量|Badcase/u, 'measurement'],
    [/问题|失败|归因|异常|恢复|解决/u, 'problem-solving'],
    [/执行|结果|上线|发布|灰度/u, 'execution'],
    [/风险|兜底|真实性|核验/u, 'risk'],
    [/学习|适应|复盘|改进/u, 'learning'],
    [/主动|责任/u, 'ownership'],
    [/动机|岗位匹配|求职/u, 'motivation'],
    [/AI\s*产品|企业软件|专业能力/u, 'professional'],
    [/客户|售后|投诉|接待|客服/u, 'customer-service'],
    [/销售|成交|业绩|营销/u, 'sales'],
    [/开发|代码|编程|架构|Java|Python|测试/iu, 'engineering'],
    [/教学|培训|课程|学生/u, 'teaching'],
    [/采购|供应链|库存|物流/u, 'supply-chain'],
    [/财务|会计|审计|核算|预算/u, 'finance']
  ]
  return rules.filter(([pattern]) => pattern.test(value)).map(([, tag]) => tag)
}

function allFacts(card: CapabilityCard): CapabilityFact[] {
  return [
    ...card.confirmedRoles, ...card.pendingRoles, ...card.confirmedActions, ...card.confirmedResults,
    ...card.confirmedMetrics, ...card.toolsAndMethods, ...(card.timeInfo ? [card.timeInfo] : []), ...(card.teamInfo ? [card.teamInfo] : [])
  ]
}

function cardText(card: CapabilityCard): string {
  return [card.name, ...card.capabilityDirections, ...card.questionTypes, ...allFacts(card).map((fact) => fact.confirmedText || fact.originalText)].join(' ')
}

function linksFor(seed: CapabilitySeed, cards: CapabilityCard[]): JobCapabilityLink[] {
  const seedTags = new Set(semanticTags(`${seed.name} ${seed.line?.text ?? ''}`))
  return cards
    .filter((card) => card.status !== 'rejected')
    .map((card) => {
      const facts = allFacts(card)
      const cardTags = new Set(semanticTags(cardText(card)))
      const common = [...seedTags].filter((tag) => cardTags.has(tag))
      const relatedFacts = facts.filter((fact) => semanticTags(fact.confirmedText || fact.originalText).some((tag) => seedTags.has(tag))).slice(0, 4)
      const directionMatch = card.capabilityDirections.some((direction) => semanticTags(direction).some((tag) => seedTags.has(tag)))
      const score = common.length * 2 + relatedFacts.length + (directionMatch ? 1 : 0)
      return { card, relatedFacts, common, score }
    })
    .filter((item) => item.score > 0 && item.relatedFacts.length > 0)
    .sort((left, right) => right.score - left.score || left.card.id.localeCompare(right.card.id))
    .slice(0, 4)
    .map(({ card, relatedFacts, common }) => ({
      cardId: card.id,
      reason: `${card.name} 与该能力共同覆盖${common.map((tag) => ({
        'user-research': '用户研究', requirements: '需求与方案', collaboration: '协作推进', llm: '大模型方法', measurement: '数据与评测',
        'problem-solving': '问题解决', execution: '执行结果', risk: '风险核验', learning: '学习复盘', ownership: '主动负责', motivation: '岗位匹配', professional: '专业经验'
      })[tag]).filter(Boolean).join('、') || '相关事实'}。`,
      factIds: relatedFacts.map((fact) => fact.id)
    }))
}

export function evidenceFor(links: JobCapabilityLink[], cards: CapabilityCard[]): { strength: EvidenceStrength; missing: string[] } {
  if (!links.length) return { strength: 'gap', missing: ['相关经历', '本人行动', '可确认结果'] }
  const byId = new Map(cards.map((card) => [card.id, card]))
  const usable = links.flatMap((link) => {
    const card = byId.get(link.cardId)
    if (!card || ['rejected', 'source-stale', 'pending'].includes(card.status)) return []
    const ids = new Set(link.factIds)
    return [{
      confirmed: allFacts(card).filter((fact) => ids.has(fact.id) && fact.status === 'confirmed'),
      actions: card.confirmedActions.filter((fact) => ids.has(fact.id) && fact.status === 'confirmed'),
      results: card.confirmedResults.filter((fact) => ids.has(fact.id) && fact.status === 'confirmed'),
      tools: card.toolsAndMethods.filter((fact) => ids.has(fact.id) && fact.status === 'confirmed')
    }]
  })
  if (!usable.length) return { strength: 'pending', missing: ['来源或候选内容仍待确认'] }
  const hasStrong = usable.some((item) => item.actions.length > 0 && item.results.length > 0)
  if (hasStrong) return { strength: 'strong', missing: [] }
  const hasExperience = usable.some((item) => item.actions.length > 0 || item.results.length > 0)
  if (hasExperience) {
    const hasAction = usable.some((item) => item.actions.length > 0)
    const hasResult = usable.some((item) => item.results.length > 0)
    return { strength: 'medium', missing: [...(!hasAction ? ['本人行动'] : []), ...(!hasResult ? ['可确认结果'] : [])] }
  }
  const hasFacts = usable.some((item) => item.confirmed.length > 0)
  return hasFacts ? { strength: 'weak', missing: ['具体场景', '本人行动', '可确认结果'] } : { strength: 'pending', missing: ['关联事实仍待确认'] }
}

/** Explain this requirement's own links; unrelated confirmed cards prove nothing. */
export function explainJobEvidence(capability: JobCapability, cards: CapabilityCard[], currentSnapshotId: string): {
  state: 'unorganized' | 'unlinked' | 'unconfirmed' | 'unavailable' | 'strong' | 'medium' | 'weak'
  label: string; description: string; strength: EvidenceStrength; missing: string[]
} {
  const current = cards.filter((card) => card.projectId === capability.projectId && card.projectSnapshotId === capability.projectSnapshotId)
  const related = capability.links.map((link) => current.find((card) => card.id === link.cardId)).filter((card): card is CapabilityCard => Boolean(card))
  if (capability.projectSnapshotId !== currentSnapshotId || (capability.links.length > 0 && !related.some((card) => !['rejected', 'source-stale'].includes(card.status)))) {
    return { state: 'unavailable', label: '来源待重新核对', description: '本项的关联素材已变更、被拒绝或不存在。请重新整理当前资料；旧证据不再当作有效依据。', strength: 'pending', missing: ['当前可核对来源'] }
  }
  if (!capability.links.length) {
    const organized = current.some((card) => !['rejected', 'source-stale'].includes(card.status))
    return { state: organized ? 'unlinked' : 'unorganized', label: organized ? '暂无关联证据' : '先整理经历', description: organized ? '当前没有找到与这一项关联的事实。其他方向已有卡片不代表本项已确认，也不能据此判定你没有能力。' : '本场尚无可用经历卡片。先整理素材，再逐项核对；现在不作能力缺口判断。', strength: 'gap', missing: ['相关经历', '本人行动', '可确认结果'] }
  }
  const result = evidenceFor(capability.links, current)
  const labels = { strong: '强依据', medium: '中等依据', weak: '弱依据', pending: '相关素材待确认', gap: '暂无关联证据' }
  const descriptions = { strong: '本项关联的已确认事实包含同一经历的本人行动与可核对结果；不等于已经满足招聘方的全部标准。', medium: '本项已有关联事实，但本人行动或结果仍不完整。请按下方具体字段补齐。', weak: '本项仅有已确认的角色、工具或其他局部事实，尚不能支撑完整经历说明。', pending: '本项已有相关候选素材，但卡片或关联字段未确认。先核对这些原句，不要把待确认误当成没有经历。', gap: '本项暂无可用事实依据；这不是不胜任的结论。' }
  return { state: result.strength === 'pending' ? 'unconfirmed' : result.strength === 'gap' ? 'unlinked' : result.strength, label: labels[result.strength], description: descriptions[result.strength], strength: result.strength, missing: result.missing }
}

function questionDirections(seed: CapabilitySeed): string[] {
  const map: Record<string, string[]> = {
    'user-research': ['用户研究方法', '需求取舍'], requirements: ['需求拆解', '方案设计'], collaboration: ['跨团队推进', '冲突处理'],
    llm: ['技术理解', '落地方法'], measurement: ['指标设计', '效果验证'], 'problem-solving': ['复杂问题分析', '失败复盘'],
    execution: ['执行过程', '量化结果'], risk: ['风险识别', '真实性核验'], learning: ['学习能力', '适应变化'], ownership: ['主动性', '责任边界'],
    motivation: ['求职动机', '岗位匹配'], professional: ['专业能力', '岗位经验']
  }
  return [...new Set(semanticTags(`${seed.name} ${seed.line?.text ?? ''}`).flatMap((tag) => map[tag] ?? []))].slice(0, 4)
}

function currentJd(project: InterviewProject): DocumentSessionSnapshot {
  const snapshot = project.snapshots.find((item) => item.id === project.currentSnapshotId)
  if (!snapshot) throw new Error('项目当前资料快照不存在。')
  return snapshot.jobDescription
}

export function generateJobCapabilityMatrix(project: InterviewProject, cards: CapabilityCard[], now = Date.now()): JobCapability[] {
  const jd = currentJd(project)
  return seeds(jd).map((seed) => {
    const links = linksFor(seed, cards.filter((card) => card.projectId === project.id && card.projectSnapshotId === project.currentSnapshotId))
    const evidence = evidenceFor(links, cards)
    return {
      id: `jobcap-${stableHash(`${project.id}|${project.currentSnapshotId}|${seed.sourceLevel}|${seed.name}`)}`,
      projectId: project.id,
      projectSnapshotId: project.currentSnapshotId,
      name: seed.name,
      definition: seed.line ? `考察你能否在具体工作中满足“${seed.line.text}”。${seed.sourceLevel === 'jd-inferred' ? '这是从职责提出的准备方向，不等于公司明确的评价标准。' : '该方向来自本场 JD 的要求，不是对你能力的结论。'}` : `通用准备方向：${seed.name}。仅辅助检查，不代表本场 JD 的明确要求。`,
      observationCriteria: [`说明与${seed.name}相关的实际场景`, '说清自己的职责与具体行动', '提供真实结果、验证方式及可核对依据'],
      analysisSource: 'local-rules',
      sourceLevel: seed.sourceLevel,
      sourceLabel: SOURCE_LABELS[seed.sourceLevel],
      ...(seed.line ? { sourceAnchor: anchor(jd, seed.line) } : {}),
      importance: seed.importance,
      links,
      evidenceStrength: evidence.strength,
      missingFields: evidence.missing,
      questionDirections: questionDirections(seed),
      createdAt: now,
      updatedAt: now
    }
  })
}

export function recalculateJobCapabilityMatrix(matrix: JobCapability[], cards: CapabilityCard[], now = Date.now()): JobCapability[] {
  return matrix.map((capability) => {
    const projectCards = cards.filter((card) => card.projectId === capability.projectId && card.projectSnapshotId === capability.projectSnapshotId)
    const seed: CapabilitySeed = {
      name: capability.name,
      sourceLevel: capability.sourceLevel,
      importance: capability.importance,
      ...(capability.sourceAnchor ? { line: { text: capability.sourceAnchor.quote, start: capability.sourceAnchor.range.start } } : {})
    }
    const links = capability.analysisSource === 'model-assisted'
      ? capability.links.flatMap((link) => {
          const card = projectCards.find((item) => item.id === link.cardId && item.status !== 'rejected' && item.status !== 'source-stale')
          if (!card) return []
          const factIds = link.factIds.filter((id) => allFacts(card).some((fact) => fact.id === id))
          return factIds.length ? [{ ...link, factIds }] : []
        })
      : linksFor(seed, projectCards)
    const evidence = evidenceFor(links, projectCards)
    return { ...capability, links, evidenceStrength: evidence.strength, missingFields: evidence.missing, updatedAt: now }
  })
}
