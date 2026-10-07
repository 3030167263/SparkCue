import { fingerprintContent } from './documentIdentity'
import { structureForDocument } from './documentStructure'
import { containsCredentialText, isUsableSourceStatement } from './sourceQuality'
import type {
  CapabilityCard,
  CapabilityFact,
  CapabilityFactKind,
  CapabilityMetric,
  DocumentSessionSnapshot,
  InterviewProject,
  KnowledgeDocument,
  SourceAnchor
} from './types'

export type CapabilitySegment = { title: string; text: string; start: number; end: number; pages: number[] }

const ACTION = /(?:担任|负责|参与|主导|推动|访谈|设计|建立|搭建|优化|协调|跟进|完成|独立|使用|改进|拆解|制定|验证|复盘|分析|交付|接待|维护|开发|实施|运营|销售|采购|审核|培训|教学|护理|诊疗|检修|生产|管理|编写|组织|处理|执行)/u
// Activity volume or test coverage alone is not an outcome. Keep those as
// actions/metrics until the source states a delivered or measured effect.
const RESULT = /(?:提升|下降|增长|降低|扩大|上线|发布|达到|缩短|节省|成功率|解决率|处理时长)/u
const ROLE = /(?:担任|作为|任职为|角色[：:]?)\s*[“"']?([^，。；\n]{2,28})/u
const METRIC = /(?:从\s*)?\d+(?:\.\d+)?\s*(?:%|％|人|名|个|条|周|月|年|次|小时|分钟|天)(?:\s*(?:提升|下降|增长|降低|到|至)\s*\d+(?:\.\d+)?\s*(?:%|％|人|名|个|条|周|月|年|次|小时|分钟|天)?)?/gu
const TIME = /(?:19|20)\d{2}[.年/-]\d{1,2}(?:\s*[—–~-]\s*(?:(?:19|20)\d{2}[.年/-]\d{1,2}|至今))?/u
const TOOL = /\b(?:RAG|Agent|Prompt(?: Engineering)?|SQL|Badcase|A\/B|VAD|ASR)\b|(?:状态机|用户研究|离线评测集|灰度监控|数据分析|需求拆解|人工兜底)/giu

function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function clean(value: string): string {
  // Preserve internal whitespace: every displayed fact must remain locatable verbatim.
  return value.replace(/^\s*(?:[-*•]|\d+[.、])\s*/u, '').trim()
}

export function capabilityDocuments(project: InterviewProject): DocumentSessionSnapshot[] {
  const snapshot = project.snapshots.find((item) => item.id === project.currentSnapshotId)
  return snapshot ? [snapshot.primaryResume, ...snapshot.supplementaryResumes, ...snapshot.workMaterials] : []
}

export function capabilitySegments(document: DocumentSessionSnapshot): CapabilitySegment[] {
  const headingMatches = [...document.content.matchAll(/^#{1,3}\s+(.+)$/gmu)]
  const usefulHeadings = headingMatches.filter((match) => !/(?:个人概览|教育经历|专业技能|本文件仅用于|已知边界)/u.test(match[1]))
  const levelThree = usefulHeadings.filter((match) => match[0].startsWith('###'))
  const selected = levelThree.length ? levelThree : document.type === 'project' || document.type === 'portfolio' ? usefulHeadings.slice(0, 1) : []
  if (selected.length) {
    return selected.map((match, index) => {
      const start = match.index ?? 0
      const end = selected[index + 1]?.index ?? document.content.length
      const title = clean(match[1].split('｜')[0])
      return { title, text: document.content.slice(start, end), start, end, pages: [] }
    })
  }
  const structure = structureForDocument(document.content, document.type, document.metadata?.structure)
  return structure.blocks
    .filter((block) => document.type !== 'resume' || ['work', 'internship', 'projects'].includes(block.kind) || (block.kind === 'pending' && ACTION.test(block.text)))
    .map((block) => ({ title: block.title, text: block.text, start: block.sourceStart, end: block.sourceEnd, pages: block.sourcePages }))
}

function source(document: DocumentSessionSnapshot, quote: string, preferredStart: number): SourceAnchor | undefined {
  const local = document.content.indexOf(quote, preferredStart)
  const start = local >= 0 ? local : document.content.indexOf(quote)
  if (start < 0) return undefined
  const before = document.content.slice(0, start)
  const page = [...before.matchAll(/\[第\s*(\d+)\s*页\]/gu)].at(-1)?.[1]
  return {
    documentId: document.id,
    documentRootId: document.rootId,
    documentName: document.name,
    documentVersion: document.version,
    contentHash: document.contentHash,
    ...(page ? { page: Number(page) } : {}),
    range: { start, end: start + quote.length },
    quote
  }
}

function fact(kind: CapabilityFactKind, text: string, anchor: SourceAnchor): CapabilityFact {
  return { id: `fact-${stableHash(`${kind}|${anchor.documentId}|${anchor.range.start}|${text}`)}`, kind, originalText: text, status: 'pending', source: anchor }
}

function uniqueFacts<T extends CapabilityFact>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = `${item.kind}|${item.source.documentRootId}|${item.source.range.start}|${clean(item.originalText).toLowerCase()}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function directionsFor(text: string): string[] {
  const directions: string[] = []
  const rules: Array<[RegExp, string]> = [
    [/访谈|用户研究|反馈/u, '用户研究'], [/需求|意图|拆解/u, '需求分析'], [/协调|团队|推动|交付/u, '跨团队推进'],
    [/RAG|Agent|Prompt|状态机/iu, 'AI 产品能力'], [/评测|测试|Badcase|质量/u, '质量与验证'], [/数据|指标|%|提升|下降/u, '数据分析与结果']
  ]
  for (const [matcher, label] of rules) if (matcher.test(text)) directions.push(label)
  return directions.length ? directions : ['经历说明']
}

function questionTypesFor(cardText: string): string[] {
  const types = ['项目介绍', '个人贡献']
  if (RESULT.test(cardText)) types.push('结果与影响')
  if (/协作|团队|协调/u.test(cardText)) types.push('团队协作')
  if (/失败|复盘|改进|回滚/u.test(cardText)) types.push('复盘与改进')
  return [...new Set(types)]
}

export function candidateFromSegment(project: InterviewProject, document: DocumentSessionSnapshot, segment: CapabilitySegment, now: number): CapabilityCard | undefined {
  // Negative baselines must not suppress later positive actions. Preserve
  // verbatim clause anchors instead of rewriting the original document.
  const lines = segment.text.split(/\r?\n/gu).flatMap((line) =>
    /没有|未记录|未明确|未负责|未参与|不得/u.test(line) || containsCredentialText(line)
      ? line.split(/[，,。；;]|(?=(?:但是|但|随后|后来|此后|之后)(?:我|我们|由我|主导|负责|搭建|建立|推动))/gu) : [line]
  ).map(clean).filter((line) => isUsableSourceStatement(line) && !line.startsWith('#') && !line.startsWith('>'))
  if (!lines.length) return undefined
  const allFacts: CapabilityFact[] = []
  const roles: CapabilityFact[] = []
  const pendingRoles: CapabilityFact[] = []
  const actions: CapabilityFact[] = []
  const results: CapabilityFact[] = []
  const metrics: CapabilityMetric[] = []
  const tools: CapabilityFact[] = []
  const unknowns: string[] = []
  let timeInfo: CapabilityFact | undefined
  let teamInfo: CapabilityFact | undefined

  for (const line of lines) {
    const anchor = source(document, line, segment.start)
    if (!anchor) continue
    const unknown = /没有|未记录|未明确|未负责|未参与|不得由模型补写/u.test(line) && !/仅用于.*验收/u.test(line)
    if (unknown) { unknowns.push(line); continue }
    const roleMatch = line.match(ROLE)
    if (roleMatch && !/没有|未明确/u.test(line)) roles.push(fact('role', clean(roleMatch[1]), anchor))
    else if (/负责|参与/u.test(line) && !/没有|未明确/u.test(line)) pendingRoles.push(fact('role', line, anchor))
    if (ACTION.test(line) && !/没有|未记录|不得/u.test(line)) actions.push(fact('action', line, anchor))
    if (RESULT.test(line) && !/没有|未记录|不得/u.test(line)) results.push(fact('result', line, anchor))
    for (const match of line.matchAll(METRIC)) {
      const value = match[0]
      const unit = value.match(/%|％|人|名|个|条|周|月|年|次|小时|分钟|天/u)?.[0] ?? ''
      metrics.push({ ...fact('metric', value, anchor), kind: 'metric', value, unit })
    }
    for (const match of line.matchAll(TOOL)) tools.push(fact('tool', match[0], anchor))
    if (!timeInfo) {
      const match = line.match(TIME) ?? segment.text.match(TIME)
      const timeAnchor = match ? source(document, match[0], segment.start) : undefined
      if (match && timeAnchor) timeInfo = fact('time', match[0], timeAnchor)
    }
    if (!teamInfo && /团队|\d+\s*人/u.test(line)) teamInfo = fact('team', line, anchor)
  }
  allFacts.push(...roles, ...pendingRoles, ...actions, ...results, ...metrics, ...tools, ...(timeInfo ? [timeInfo] : []), ...(teamInfo ? [teamInfo] : []))
  if (!allFacts.length && !unknowns.length) return undefined
  const anchors = uniqueFacts(allFacts).map((item) => item.source).filter((item, index, list) => list.findIndex((other) => other.documentId === item.documentId && other.range.start === item.range.start && other.quote === item.quote) === index)
  const text = `${segment.title}\n${lines.join('\n')}`
  const confirmedRoles = uniqueFacts(roles)
  const confirmedActions = uniqueFacts(actions)
  const confirmedResults = uniqueFacts(results)
  const confirmedMetrics = uniqueFacts(metrics)
  const toolsAndMethods = uniqueFacts(tools)
  const available = [confirmedRoles.length > 0, confirmedActions.length > 0, confirmedResults.length > 0, confirmedMetrics.length > 0, toolsAndMethods.length > 0]
  const completeness = Math.round(available.filter(Boolean).length / available.length * 100)
  return {
    id: `card-${stableHash(`${project.id}|${document.rootId}|${segment.start}|${segment.title}`)}`,
    projectId: project.id,
    projectSnapshotId: project.currentSnapshotId,
    name: segment.title || document.name.replace(/\.[^.]+$/u, ''),
    status: 'pending',
    confirmedRoles,
    pendingRoles: uniqueFacts(pendingRoles),
    confirmedActions,
    confirmedResults,
    confirmedMetrics,
    toolsAndMethods,
    timeInfo,
    teamInfo,
    unknowns: [...new Set(unknowns)],
    capabilityDirections: directionsFor(text),
    questionTypes: questionTypesFor(text),
    sourceAnchors: anchors,
    completeness,
    extractionSource: 'local-rules',
    extractionWarnings: pendingRoles.length && !roles.length ? ['资料包含职责描述，但没有可定位的正式角色名称；角色保持待确认。'] : [],
    createdAt: now,
    updatedAt: now
  }
}

export function extractLocalCapabilityCards(project: InterviewProject, now = Date.now()): CapabilityCard[] {
  const candidates = capabilityDocuments(project).flatMap((document) => capabilitySegments(document).map((segment) => candidateFromSegment(project, document, segment, now)).filter((card): card is CapabilityCard => Boolean(card)))
  const seen = new Set<string>()
  return candidates.filter((card) => {
    const key = `${card.projectId}|${card.sourceAnchors[0]?.documentRootId}|${card.sourceAnchors[0]?.range.start}|${card.name.toLowerCase()}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function validateCapabilityCard(card: CapabilityCard, documents: Array<DocumentSessionSnapshot | KnowledgeDocument>): string[] {
  const errors: string[] = []
  if (containsCredentialText(JSON.stringify(card))) errors.push('能力卡片含疑似凭据，不能作为事实依据。')
  const byId = new Map(documents.map((document) => [document.id, document]))
  const facts = [...card.confirmedRoles, ...card.pendingRoles, ...card.confirmedActions, ...card.confirmedResults, ...card.confirmedMetrics, ...card.toolsAndMethods, ...(card.timeInfo ? [card.timeInfo] : []), ...(card.teamInfo ? [card.teamInfo] : [])]
  for (const item of facts) {
    if (containsCredentialText(`${item.originalText}\n${item.confirmedText ?? ''}\n${item.source.quote}`)) errors.push(`${item.id} 含疑似凭据，不可用于事实。`)
    const document = byId.get(item.source.documentId)
    if (!document) { errors.push(`${item.id} 的来源文档不存在。`); continue }
    const quote = document.content.slice(item.source.range.start, item.source.range.end)
    if (quote !== item.source.quote || !document.content.includes(item.source.quote)) errors.push(`${item.id} 的来源原句无法定位。`)
    if (item.kind === 'metric' && !item.source.quote.includes(item.originalText)) errors.push(`${item.id} 的数字不在来源原句中。`)
    if (item.kind === 'role' && card.confirmedRoles.some((role) => role.id === item.id) && !item.source.quote.includes(item.originalText)) errors.push(`${item.id} 的角色词不在来源原句中。`)
  }
  return [...new Set(errors)]
}

function mapFacts(card: CapabilityCard, mapper: (fact: CapabilityFact) => CapabilityFact): CapabilityCard {
  return {
    ...card,
    confirmedRoles: card.confirmedRoles.map(mapper), pendingRoles: card.pendingRoles.map(mapper),
    confirmedActions: card.confirmedActions.map(mapper), confirmedResults: card.confirmedResults.map(mapper),
    confirmedMetrics: card.confirmedMetrics.map((item) => mapper(item) as CapabilityMetric), toolsAndMethods: card.toolsAndMethods.map(mapper),
    timeInfo: card.timeInfo ? mapper(card.timeInfo) : undefined, teamInfo: card.teamInfo ? mapper(card.teamInfo) : undefined
  }
}

export function confirmCapabilityCard(card: CapabilityCard, edits: Record<string, string> = {}, now = Date.now()): CapabilityCard {
  const updated = mapFacts(card, (item) => ({ ...item, confirmedText: edits[item.id]?.trim() || item.confirmedText || item.originalText, status: item.status === 'source-stale' ? 'source-stale' : 'confirmed' }))
  const hasPendingRole = updated.pendingRoles.length > 0 && updated.confirmedRoles.length === 0
  return { ...updated, status: hasPendingRole || updated.unknowns.length ? 'partial' : 'confirmed', updatedAt: now }
}

export function rejectCapabilityCard(card: CapabilityCard, now = Date.now()): CapabilityCard {
  return { ...mapFacts(card, (item) => ({ ...item, status: 'rejected' })), status: 'rejected', updatedAt: now }
}

export function reconcileCardsWithDocumentRevision(cards: CapabilityCard[], revision: KnowledgeDocument, now = Date.now()): CapabilityCard[] {
  return cards.map((card) => {
    if (!card.sourceAnchors.some((anchor) => anchor.documentRootId === (revision.rootId || revision.id))) return card
    let stale = false
    const remap = (item: CapabilityFact): CapabilityFact => {
      if (item.source.documentRootId !== (revision.rootId || revision.id)) return item
      const start = revision.content.indexOf(item.source.quote)
      if (start < 0) { stale = true; return { ...item, status: 'source-stale' } }
      return { ...item, source: { ...item.source, documentId: revision.id, documentName: revision.name, documentVersion: revision.version || 1, contentHash: revision.contentHash || fingerprintContent(revision.content), range: { start, end: start + item.source.quote.length } } }
    }
    const updated = mapFacts(card, remap)
    const sourceAnchors = updated.sourceAnchors.map((anchor) => {
      if (anchor.documentRootId !== (revision.rootId || revision.id)) return anchor
      const start = revision.content.indexOf(anchor.quote)
      if (start < 0) { stale = true; return anchor }
      return { ...anchor, documentId: revision.id, documentName: revision.name, documentVersion: revision.version || 1, contentHash: revision.contentHash || fingerprintContent(revision.content), range: { start, end: start + anchor.quote.length } }
    })
    return { ...updated, sourceAnchors, status: stale ? 'source-stale' : updated.status, updatedAt: now }
  })
}

export function compactCapabilityPayload(card: CapabilityCard): string {
  const render = (facts: CapabilityFact[], limit: number): string => [...new Set(facts
    .filter((item) => item.status !== 'rejected')
    .map((item) => `${item.status === 'pending' ? '待确认：' : ''}${item.confirmedText || item.originalText}`))]
    .slice(0, limit)
    .join('；') || '无'
  return [
    `卡片：${card.name}`,
    `角色：${render([...card.confirmedRoles, ...card.pendingRoles], 2)}`,
    `行动：${render(card.confirmedActions, 3)}`,
    `结果：${render(card.confirmedResults, 2)}`,
    `未知项：${card.unknowns.slice(0, 2).join('；') || '无'}`,
    `来源：${[...new Set(card.sourceAnchors.map((item) => `${item.documentName} V${item.documentVersion}`))].join('、')}`
  ].join('\n')
}

export function selectCapabilityCards(cards: CapabilityCard[], projectId: string, question: string, limit = 4): CapabilityCard[] {
  const tokens = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])]
  return cards.filter((card) => card.projectId === projectId && ['confirmed', 'partial'].includes(card.status) && !containsCredentialText(JSON.stringify(card))).map((card) => {
    const content = `${card.name} ${card.capabilityDirections.join(' ')} ${card.questionTypes.join(' ')} ${compactCapabilityPayload(card)}`.toLowerCase()
    return { card, score: tokens.reduce((score, token) => score + (content.includes(token) ? 2 : 0), 0) + card.completeness / 100 }
  }).sort((left, right) => right.score - left.score || left.card.id.localeCompare(right.card.id)).slice(0, Math.max(2, Math.min(4, limit))).map((item) => item.card)
}
