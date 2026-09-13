import { reviewSession } from './sessionReview'
import { structureForDocument } from './documentStructure'
import type { InterviewSession, KnowledgeDocument, ProfileFact, ProfileInference, ProfileRevisionSnapshot, UserProfile } from './types'

export function createEmptyUserProfile(): UserProfile {
  return {
    id: 'local-user-profile',
    revision: 1,
    updatedAt: 0,
    autoUpdateFromResumes: true,
    autoUpdateFromReviews: false,
    documentedFacts: [],
    inferences: [],
    trainingSignals: [],
    manualNotes: [],
    revisions: []
  }
}

function excerpt(text: string, max = 150): string {
  const value = text.replace(/\s+/gu, ' ').trim()
  return value.length > max ? `${value.slice(0, max)}…` : value
}

function categoryFor(kind: string): ProfileFact['category'] {
  if (kind === 'skills') return 'skills'
  if (kind === 'projects') return 'project'
  if (kind === 'education') return 'education'
  if (kind === 'work' || kind === 'internship') return 'experience'
  return 'other'
}

function resumeFacts(documents: KnowledgeDocument[]): ProfileFact[] {
  const facts: ProfileFact[] = []
  for (const document of documents.filter((item) => item.type === 'resume')) {
    const blocks = structureForDocument(document.content, document.type, document.metadata?.structure).blocks
      .filter((block) => !block.needsReview && ['skills', 'work', 'internship', 'projects', 'education', 'overview'].includes(block.kind))
      .slice(0, 6)
    for (const block of blocks) {
      facts.push({
        id: `${document.id}:${block.id}`,
        text: excerpt(block.text),
        category: categoryFor(block.kind),
        sourceDocumentId: document.id,
        sourceShortId: document.shortId || document.id,
        sourceVersion: document.version || 1,
        sourceRange: { start: block.sourceStart, end: block.sourceEnd }
      })
    }
  }
  return facts.slice(0, 36)
}

function deterministicInferences(documents: KnowledgeDocument[], facts: ProfileFact[]): ProfileInference[] {
  const resumeCount = documents.filter((item) => item.type === 'resume').length
  const categories = [...new Set(facts.map((fact) => fact.category))]
  if (!resumeCount) return []
  return [
    { id: 'resume-coverage', text: `已从 ${resumeCount} 份本地简历版本提取可追溯资料片段。`, basis: facts.map((fact) => fact.sourceShortId).filter((value, index, values) => values.indexOf(value) === index) },
    ...(categories.length ? [{ id: 'resume-categories', text: `资料覆盖的已识别类别：${categories.join('、')}。这只是资料覆盖范围，不代表能力等级判断。`, basis: categories }] : [])
  ]
}

function reviewSignals(sessions: InterviewSession[]): string[] {
  return sessions.filter((session) => session.endedAt).flatMap((session) => reviewSession(session).improvements).slice(0, 16)
}

/** Rebuilds only from local, traceable inputs. Model output is never promoted to a profile fact. */
export function refreshUserProfile(profile: UserProfile, documents: KnowledgeDocument[], sessions: InterviewSession[], reason: 'resume' | 'review' | 'manual' | 'restore', now = Date.now()): UserProfile {
  const documentedFacts = profile.autoUpdateFromResumes || reason === 'manual' || reason === 'restore' ? resumeFacts(documents) : profile.documentedFacts
  const inferences = profile.autoUpdateFromResumes || reason === 'manual' || reason === 'restore' ? deterministicInferences(documents, documentedFacts) : profile.inferences
  const trainingSignals = profile.autoUpdateFromReviews ? reviewSignals(sessions) : profile.trainingSignals
  const previous: UserProfile['revisions'] = profile.updatedAt ? [{
    revision: profile.revision,
    updatedAt: profile.updatedAt,
    documentedFacts: profile.documentedFacts,
    inferences: profile.inferences,
    trainingSignals: profile.trainingSignals,
    manualNotes: profile.manualNotes,
    reason
  }] : []
  return {
    ...profile,
    revision: profile.revision + 1,
    updatedAt: now,
    documentedFacts,
    inferences,
    trainingSignals,
    revisions: [...previous, ...profile.revisions].slice(0, 12)
  }
}

export function setUserProfileManualNotes(profile: UserProfile, manualNotes: string[], now = Date.now()): UserProfile {
  const previous: ProfileRevisionSnapshot = {
    revision: profile.revision,
    updatedAt: profile.updatedAt,
    documentedFacts: profile.documentedFacts,
    inferences: profile.inferences,
    trainingSignals: profile.trainingSignals,
    manualNotes: profile.manualNotes,
    reason: 'manual'
  }
  return {
    ...profile,
    revision: profile.revision + 1,
    updatedAt: now,
    manualNotes,
    revisions: [previous, ...profile.revisions].slice(0, 12)
  }
}

export function restoreUserProfileRevision(profile: UserProfile, revision: number, now = Date.now()): UserProfile | undefined {
  const target = profile.revisions.find((item) => item.revision === revision)
  if (!target) return undefined
  const current: ProfileRevisionSnapshot = {
    revision: profile.revision,
    updatedAt: profile.updatedAt,
    documentedFacts: profile.documentedFacts,
    inferences: profile.inferences,
    trainingSignals: profile.trainingSignals,
    manualNotes: profile.manualNotes,
    reason: 'restore'
  }
  const revisions: UserProfile['revisions'] = [current, ...profile.revisions].slice(0, 12)
  return {
    ...profile,
    revision: profile.revision + 1,
    updatedAt: now,
    documentedFacts: target.documentedFacts,
    inferences: target.inferences,
    trainingSignals: target.trainingSignals,
    manualNotes: target.manualNotes,
    revisions
  }
}
