import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractLocalCapabilityCards } from '../src/shared/capabilityCards'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { createInterviewProject } from '../src/shared/interviewProjects'
import { generateJobCapabilityMatrix } from '../src/shared/jobCapabilityMatrix'
import {
  completePreparationTask,
  createPreparationArtifact,
  createReviewPreparationTask,
  createUserPreparationTask,
  generatePreparationTasks,
  sortPreparationTasks,
  transitionPreparationTask,
  upsertReviewPreparationTask,
  validatePreparationTask
} from '../src/shared/preparationTasks'
import type { CapabilityCard, InterviewProject, KnowledgeDocument, PreparationTask } from '../src/shared/types'

const FIXTURE_DIR = resolve(process.cwd(), 'docs/p0/fixtures')
const NOW = 1_800_000_000_000

function fixtureText(name: string): string {
  return readFileSync(resolve(FIXTURE_DIR, name), 'utf8')
}

function document(id: string, type: KnowledgeDocument['type'], name: string, content: string): KnowledgeDocument {
  return {
    id, rootId: id, shortId: `${type === 'resume' ? 'CV' : type === 'job-description' ? 'JD' : 'MAT'}-P0`, version: 1,
    name, type, content, contentHash: fingerprintContent(content), createdAt: NOW,
    metadata: {
      ...(type === 'job-description' ? { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: content } } : {}),
      structure: parseDocumentStructure(content, type, NOW)
    }
  }
}

function fixture(): { project: InterviewProject; cards: CapabilityCard[]; matrix: ReturnType<typeof generateJobCapabilityMatrix> } {
  const documents = [
    document('resume-p0', 'resume', '林晓验收简历', fixtureText('resume.md')),
    document('jd-p0', 'job-description', 'AI 产品经理 JD', fixtureText('job-description.md')),
    document('material-p0', 'project', '客户服务智能体项目资料', fixtureText('project-material.md'))
  ]
  const project = createInterviewProject(documents, {
    companyName: '星云智研', targetRole: 'AI 产品经理', round: '一面', primaryResumeId: 'resume-p0',
    supplementaryResumeIds: [], jobDescriptionId: 'jd-p0', workMaterialIds: ['material-p0']
  }, NOW)
  const cards = extractLocalCapabilityCards(project, NOW + 1_000)
  return { project, cards, matrix: generateJobCapabilityMatrix(project, cards, NOW + 2_000) }
}

describe('project preparation tasks', () => {
  it('creates at least one source-bound task for every high-priority evidence gap', () => {
    const { project, cards, matrix } = fixture()
    const tasks = generatePreparationTasks(project, matrix, cards, [], NOW + 3_000)
    const highGaps = matrix.filter((item) => item.importance === 'high' && item.evidenceStrength === 'gap')
    for (const capability of highGaps) {
      expect(tasks.some((task) => task.jobCapabilityId === capability.id && task.origin.type === 'job-capability')).toBe(true)
    }
    expect(tasks.every((task) => validatePreparationTask(task).length === 0)).toBe(true)
    expect(tasks.every((task) => task.reason && task.origin.sourceId && task.completionCriteria)).toBe(true)
  })

  it('is deterministic and never creates a duplicate unfinished task across refreshes', () => {
    const { project, cards, matrix } = fixture()
    let tasks: PreparationTask[] = []
    for (let run = 0; run < 10; run += 1) {
      tasks = generatePreparationTasks(project, matrix, cards, tasks, NOW + 3_000 + run)
      const unfinished = tasks.filter((task) => ['pending', 'in-progress'].includes(task.status))
      expect(new Set(unfinished.map((task) => task.dedupeKey)).size).toBe(unfinished.length)
      expect(new Set(unfinished.map((task) => task.id)).size).toBe(unfinished.length)
    }
  })

  it('uses the required business ordering', () => {
    const { project } = fixture()
    const base = (id: string, priority: number, status: PreparationTask['status']): PreparationTask => ({
      id, projectId: project.id, projectSnapshotId: project.currentSnapshotId, dedupeKey: id, title: id,
      type: 'fact-completion', reason: id, completionCriteria: id, status,
      origin: { type: 'user', sourceId: id, sourceLabel: '用户', reason: id, createdAt: NOW },
      occurrences: [],
      priority, createdAt: NOW, updatedAt: NOW
    })
    const sorted = sortPreparationTasks([
      base('completed', 900, 'completed'), base('medium', 300, 'pending'), base('high', 600, 'pending'), base('started', 100, 'in-progress')
    ])
    expect(sorted.map((task) => task.id)).toEqual(['high', 'medium', 'started', 'completed'])
  })

  it('refuses completion without a valid artifact', () => {
    const { project, cards, matrix } = fixture()
    const tasks = generatePreparationTasks(project, matrix, cards, [], NOW + 3_000)
    expect(() => completePreparationTask({
      taskId: tasks[0].id,
      artifact: createPreparationArtifact({ type: 'fact-confirmation', title: '空产物', content: '' }, NOW + 4_000),
      tasks, cards, matrix, now: NOW + 4_000
    })).toThrow(/完成产物/u)
  })

  it('completes a fact task atomically and recalculates the linked card and matrix', () => {
    const { project, cards, matrix } = fixture()
    const tasks = generatePreparationTasks(project, matrix, cards, [], NOW + 3_000)
    const target = tasks.find((task) => task.capabilityCardId && task.capabilityFactId)!
    expect(target).toBeTruthy()
    const content = '我已核对原资料并确认这条事实属于本人真实经历。'
    const result = completePreparationTask({
      taskId: target.id,
      artifact: createPreparationArtifact({
        type: 'fact-confirmation', title: '事实确认', content,
        cardId: target.capabilityCardId, factId: target.capabilityFactId
      }, NOW + 4_000),
      tasks, cards, matrix, now: NOW + 4_000
    })
    const completed = result.tasks.find((task) => task.id === target.id)!
    const card = result.cards.find((item) => item.id === target.capabilityCardId)!
    const fact = [
      ...card.confirmedRoles, ...card.pendingRoles, ...card.confirmedActions, ...card.confirmedResults,
      ...card.confirmedMetrics, ...card.toolsAndMethods, ...(card.timeInfo ? [card.timeInfo] : []), ...(card.teamInfo ? [card.teamInfo] : [])
    ].find((item) => item.id === target.capabilityFactId)
    expect(completed.status).toBe('completed')
    expect(completed.artifact?.content).toBe(content)
    expect(fact?.status).toBe('confirmed')
    expect(fact?.confirmedText).toBe(content)
    expect(result.matrix.every((item) => item.updatedAt === NOW + 4_000)).toBe(true)
  })

  it('allows an explicit no-information decision and removes the matching unknown item', () => {
    const { project, cards, matrix } = fixture()
    const original = cards[0]
    const card = { ...original, unknowns: ['团队规模尚未记录'] }
    const taskSet = generatePreparationTasks(project, matrix, [card, ...cards.slice(1)], [], NOW + 3_000)
    const target = taskSet.find((task) => task.capabilityCardId === card.id && task.unknownField === '团队规模尚未记录')!
    const result = completePreparationTask({
      taskId: target.id,
      artifact: createPreparationArtifact({ type: 'no-information', title: '暂无信息', content: '已核对资料，目前没有可确认的团队规模。' }, NOW + 4_000),
      tasks: taskSet, cards: [card, ...cards.slice(1)], matrix, now: NOW + 4_000
    })
    expect(result.cards.find((item) => item.id === card.id)?.unknowns).not.toContain('团队规模尚未记录')
  })

  it('requires reason and completion criteria for user-created tasks', () => {
    const { project } = fixture()
    expect(() => createUserPreparationTask({ project, title: '自定义任务', type: 'fact-completion', reason: '', completionCriteria: '' }, NOW)).toThrow(/生成原因|完成标准/u)
  })

  it('appends review occurrences to the same unfinished gap instead of duplicating the task', () => {
    const { project, cards, matrix } = fixture()
    const base = {
      project, originType: 'simulation-review' as const, sourceLabel: '模拟复盘', questionId: 'question-a',
      question: '请说明你如何推动跨团队项目。', reason: '缺少本人决策过程。',
      jobCapabilityId: matrix[0].id, capabilityCardId: cards[0].id, gapKey: 'cross-team-decision'
    }
    const first = createReviewPreparationTask({ ...base, sourceId: 'session-1' }, NOW)
    const second = createReviewPreparationTask({ ...base, sourceId: 'session-2' }, NOW + 1_000)
    const tasks = upsertReviewPreparationTask(upsertReviewPreparationTask([], first, NOW), second, NOW + 1_000)
    expect(tasks).toHaveLength(1)
    expect(tasks[0].occurrences).toHaveLength(2)
    expect(tasks[0].occurrences.map((item) => item.sourceId)).toEqual(['session-1', 'session-2'])
  })

  it('enforces task status transitions locally and never allows completed without an artifact path', () => {
    const { project } = fixture()
    const task = createUserPreparationTask({ project, title: '检查环境', type: 'environment-check', reason: '面试前校验', completionCriteria: '四项检查全部成功' }, NOW)
    expect(transitionPreparationTask(task, 'in-progress', NOW + 1).status).toBe('in-progress')
    const completed = { ...task, status: 'completed' as const, artifact: createPreparationArtifact({ type: 'environment-check', title: '检查记录', content: '全部成功', environmentChecks: { systemAudio: true, microphone: true, asr: true, model: true } }, NOW + 2) }
    expect(() => transitionPreparationTask(completed, 'pending', NOW + 3)).toThrow(/不可回退/u)
  })
})
