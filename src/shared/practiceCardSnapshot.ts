import type { CapabilityCard, CapabilityFact, PracticeCardChanges, PracticeCardSnapshot } from './types'

export function snapshotCardFacts(card: CapabilityCard): CapabilityFact[] {
  return [...card.confirmedRoles, ...card.pendingRoles, ...card.confirmedActions, ...card.confirmedResults,
    ...card.confirmedMetrics, ...card.toolsAndMethods, ...(card.timeInfo ? [card.timeInfo] : []), ...(card.teamInfo ? [card.teamInfo] : [])]
}

export function capturePracticeCards(projectId: string, projectSnapshotId: string, cardIds: string[], cards: CapabilityCard[], capturedAt: number): PracticeCardSnapshot {
  const ids = [...new Set(cardIds)]
  const selected = ids.map((id) => cards.find((card) => card.id === id && card.projectId === projectId && card.projectSnapshotId === projectSnapshotId))
  const snapshot: PracticeCardSnapshot = {
    version: 1, projectId, projectSnapshotId, capturedAt, cardIds: ids,
    missingCardIds: ids.filter((_, index) => !selected[index]),
    cards: selected.filter((card): card is CapabilityCard => Boolean(card)).map((card) => ({
      id: card.id, name: card.name, status: card.status, updatedAt: card.updatedAt,
      facts: snapshotCardFacts(card), unknowns: card.unknowns
    }))
  }
  // Deep copy source anchors too: user confirmation must not mutate prior plans.
  return JSON.parse(JSON.stringify(snapshot)) as PracticeCardSnapshot
}

export function validatePracticeCardSnapshot(snapshot: PracticeCardSnapshot | undefined, projectId: string, projectSnapshotId: string, allowedCardIds: string[]): string[] {
  if (snapshot === undefined) return [] // Legacy data remains genuinely unrecorded.
  const fail = ['练习卡片快照结构、来源或字段编号无效。']
  const text = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim())
  const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
  const ids = (value: unknown): value is string[] => Array.isArray(value) && value.every(text) && new Set(value).size === value.length
  if (!snapshot || snapshot.version !== 1 || snapshot.projectId !== projectId || snapshot.projectSnapshotId !== projectSnapshotId
    || !number(snapshot.capturedAt) || !ids(snapshot.cardIds) || !ids(snapshot.missingCardIds) || !Array.isArray(snapshot.cards)
    || snapshot.cardIds.some((id) => !allowedCardIds.includes(id)) || allowedCardIds.some((id) => !snapshot.cardIds.includes(id))) return fail
  const seen = new Set<string>()
  for (const card of snapshot.cards) {
    if (!card || !text(card.id) || !snapshot.cardIds.includes(card.id) || seen.has(card.id) || snapshot.missingCardIds.includes(card.id)
      || !text(card.name) || !['pending', 'confirmed', 'partial', 'rejected', 'source-stale'].includes(card.status)
      || !number(card.updatedAt) || !Array.isArray(card.facts) || !Array.isArray(card.unknowns) || !card.unknowns.every(text)) return fail
    seen.add(card.id)
    const factIds = new Set<string>()
    for (const fact of card.facts) {
      const anchor = fact?.source
      if (!fact || !text(fact.id) || factIds.has(fact.id) || !['role', 'action', 'result', 'metric', 'tool', 'time', 'team'].includes(fact.kind)
        || !text(fact.originalText) || (fact.confirmedText !== undefined && typeof fact.confirmedText !== 'string')
        || !['pending', 'confirmed', 'rejected', 'source-stale'].includes(fact.status)
        || !anchor || !text(anchor.documentId) || !text(anchor.documentRootId) || !text(anchor.documentName) || !text(anchor.contentHash)
        || !Number.isInteger(anchor.documentVersion) || anchor.documentVersion < 1 || !text(anchor.quote)
        || !anchor.range || !number(anchor.range.start) || !number(anchor.range.end) || anchor.range.end <= anchor.range.start) return fail
      factIds.add(fact.id)
    }
  }
  if (snapshot.missingCardIds.some((id) => !snapshot.cardIds.includes(id)) || snapshot.cardIds.some((id) => !seen.has(id) && !snapshot.missingCardIds.includes(id))) return fail
  return []
}

export function comparePracticeCardSnapshots(previous: PracticeCardSnapshot | undefined, current: PracticeCardSnapshot | undefined,
  previousCardIds: string[], currentCardIds: string[]): PracticeCardChanges {
  const result: PracticeCardChanges = {
    status: previous && current ? 'recorded' : 'unrecorded', previousCapturedAt: previous?.capturedAt, currentCapturedAt: current?.capturedAt,
    changes: [], unavailableCardIds: [],
    note: '字段变化来自两次计划创建时的独立快照，不等于面试能力进步。新选入/未选入或缺失的卡片不能据此判定新增或删除；未确认、来源过期的字段仍不是已确认事实。'
  }
  if (!previous || !current) {
    result.note = '至少一次历史记录没有保存卡片字段快照；无法核验新增或完成字段，不使用当前卡片倒推过去。'
    return result
  }
  const ids = [...new Set([...previousCardIds, ...currentCardIds])]
  for (const id of ids) {
    const before = previous.cards.find((card) => card.id === id && previousCardIds.includes(id))
    const after = current.cards.find((card) => card.id === id && currentCardIds.includes(id))
    if (!before || !after) { result.unavailableCardIds.push(id); continue }
    const factIds = [...new Set([...before.facts, ...after.facts].map((fact) => fact.id))]
    for (const factId of factIds) {
      const oldFact = before.facts.find((fact) => fact.id === factId)
      const newFact = after.facts.find((fact) => fact.id === factId)
      const change = !oldFact ? 'added' : !newFact ? 'removed'
        : oldFact.status !== 'confirmed' && newFact.status === 'confirmed' ? 'confirmed'
          : (oldFact.confirmedText ?? oldFact.originalText) !== (newFact.confirmedText ?? newFact.originalText) ? 'edited'
            : oldFact.status !== newFact.status ? 'status-changed'
              : oldFact.kind !== newFact.kind || oldFact.originalText !== newFact.originalText
                || ['documentId', 'documentRootId', 'documentName', 'documentVersion', 'contentHash', 'quote', 'page'].some((field) =>
                  oldFact.source[field as keyof typeof oldFact.source] !== newFact.source[field as keyof typeof newFact.source])
                || oldFact.source.range.start !== newFact.source.range.start || oldFact.source.range.end !== newFact.source.range.end ? 'source-changed' : undefined
      if (change) result.changes.push({ cardId: id, cardName: after.name, factId, kind: (newFact ?? oldFact)!.kind, change,
        ...(oldFact ? { previous: oldFact } : {}), ...(newFact ? { current: newFact } : {}) })
    }
  }
  return result
}

export function compactPracticeCardSnapshot(snapshot: PracticeCardSnapshot, cardIds: string[]): string[] {
  return snapshot.cards.filter((card) => cardIds.includes(card.id)).map((card) => {
    const render = (kind: CapabilityFact['kind'], limit: number) => card.facts.filter((fact) => fact.kind === kind && fact.status !== 'rejected')
      .slice(0, limit).map((fact) => `${fact.status === 'confirmed' ? '' : `${fact.status === 'source-stale' ? '来源过期' : '待确认'}：`}${fact.confirmedText || fact.originalText}`).join('；') || '无'
    return [`卡片：${card.name}`, `角色：${render('role', 2)}`, `行动：${render('action', 3)}`, `结果：${render('result', 2)}`,
      `未知项：${card.unknowns.slice(0, 2).join('；') || '无'}`,
      `来源：${[...new Set(card.facts.map((fact) => `${fact.source.documentName} V${fact.source.documentVersion}`))].join('、')}`].join('\n')
  })
}
