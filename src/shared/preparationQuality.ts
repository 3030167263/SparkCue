import { rejectCapabilityCard } from './capabilityCards'
import { generateJobCapabilityMatrix } from './jobCapabilityMatrix'
import { generatePreparationTasks } from './preparationTasks'
import { containsCredentialText, isUsableSourceStatement } from './sourceQuality'
import type { CapabilityCard, InterviewProject, JobCapability, PreparationTask } from './types'

export function unsafeCapabilityCard(card: CapabilityCard): boolean {
  return containsCredentialText(JSON.stringify(card))
}

export function unsafeJobCapability(row: JobCapability): boolean {
  return containsCredentialText(JSON.stringify(row)) || Boolean(row.sourceAnchor && !isUsableSourceStatement(row.sourceAnchor.quote))
}

/** Explicit user action only. Never edits source documents, snapshots, existing
 * completed answers or plan snapshots. Rejected cards remain recoverable. */
export function rebuildQualityFilteredPreparation(project: InterviewProject, cards: CapabilityCard[], tasks: PreparationTask[], now = Date.now()) {
  const capabilityCards = cards.map((card) => card.projectId === project.id && unsafeCapabilityCard(card) ? rejectCapabilityCard(card, now) : card)
  const jobCapabilities = generateJobCapabilityMatrix(project, capabilityCards, now)
  const retained = tasks.map((task) => task.projectId === project.id && !['completed', 'dismissed'].includes(task.status) && containsCredentialText(JSON.stringify(task))
    ? { ...task, status: 'dismissed' as const, updatedAt: now } : task)
  const preparationTasks = generatePreparationTasks(project, jobCapabilities, capabilityCards, retained, now)
  return { capabilityCards, jobCapabilities, preparationTasks }
}
