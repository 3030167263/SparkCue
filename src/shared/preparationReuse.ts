import type { PreparationAnchor } from './preparationSources'
import { validatePreparationModule, type PreparationModuleId, type PreparationRun } from './preparationWorkbench'

const anchorKey = (row: PreparationAnchor): string => JSON.stringify([row.documentId, row.documentName, row.type, row.version, row.start, row.end, row.quote])
const equal = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)

/** Reuse only proven unchanged inputs. Unknown dependencies are recomputed. */
export function reusePreparationModules(previous: PreparationRun | undefined, current: PreparationRun, endpoint: string): PreparationModuleId[] {
  if (!previous || previous.draft.id !== current.draft.id || !['complete', 'partial', 'failed'].includes(previous.phase) || !equal(previous.model, current.model) || previous.requests[0]?.endpoint !== endpoint) return []
  const withoutCount = ({ questionCount: _count, ...rest }: PreparationRun['options']): unknown => rest
  if (!equal(withoutCount(previous.options), withoutCount(current.options))) return []
  if (['company', 'role', 'officialWebsite'].some((key) => previous.draft[key as keyof PreparationRun['draft']] !== current.draft[key as keyof PreparationRun['draft']])) return []
  const publicSources = (run: PreparationRun): unknown => (run.analysisSearch ?? run.search).results.map(({ id, title, url, content, nature }) => ({ id, title, url, content, nature }))
  if (!equal(publicSources(previous), publicSources(current))) return []
  const sameAnchors = (includeResume: boolean): boolean => {
    const keys = (run: PreparationRun): string[] => run.anchors.filter((row) => includeResume || row.type !== 'resume').map(anchorKey).sort()
    const coverage = (run: PreparationRun): unknown => run.coverage.filter((row) => includeResume || row.documentId !== run.draft.primaryResumeId).map(({ documentId, totalCharacters }) => ({ documentId, totalCharacters })).sort((a, b) => a.documentId.localeCompare(b.documentId))
    return equal(keys(previous), keys(current)) && equal(coverage(previous), coverage(current))
  }
  let allowed: PreparationModuleId[] = []
  if (previous.signature === current.signature && previous.phase !== 'complete') allowed = Object.keys(previous.modules) as PreparationModuleId[]
  else if (sameAnchors(true) && previous.draft.round === current.draft.round && previous.options.questionCount !== current.options.questionCount) allowed = (Object.keys(previous.modules) as PreparationModuleId[]).filter((id) => id !== 'questions')
  else if (sameAnchors(false) && previous.options.questionCount === current.options.questionCount && (previous.draft.round !== current.draft.round || !sameAnchors(true))) allowed = ['company']
  // Force-refreshing a complete, unchanged preparation remains a fresh request.
  const mapped = new Map(current.anchors.map((row) => [anchorKey(row), row.id]))
  const old = new Map(previous.anchors.map((row) => [row.id, row]))
  const reused: PreparationModuleId[] = []
  for (const id of allowed) {
    const module = previous.modules[id]
    if (module?.phase !== 'ready') continue
    try {
      const remap = <T extends { sourceIds: string[] }>(item: T): T => ({ ...item, sourceIds: item.sourceIds.map((source) => { const anchor = old.get(source), mappedId = anchor && mapped.get(anchorKey(anchor)); if (!mappedId) throw new Error('Source changed'); return mappedId }) })
      const value = { module: id, items: module.items.map(remap), ...(module.questions ? { questions: module.questions.map(remap) } : {}) }
      current.modules[id] = validatePreparationModule(value, current.anchors, current.options.questionCount)
      reused.push(id)
    } catch { /* Changed sources or stricter rules require a new analysis. */ }
  }
  if (reused.length) { current.reusedModules = reused; current.reusedFromRunId = previous.id }
  return reused
}
