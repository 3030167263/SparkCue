import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const p0Dir = path.join(root, 'docs', 'p0')
const fixtureDir = path.join(p0Dir, 'fixtures')

describe('SparkCue P0 acceptance baseline', () => {
  it('locks a complete, unique and non-empty requirement traceability matrix', async () => {
    const matrix = JSON.parse(await readFile(path.join(p0Dir, 'requirement-traceability.json'), 'utf8')) as {
      requirementCount: number
      counts: Record<string, number>
      requirements: Array<Record<string, string>>
    }
    expect(matrix.requirementCount).toBe(281)
    expect(matrix.counts.E2E).toBe(31)
    expect(matrix.counts.DONE).toBe(14)
    expect(new Set(matrix.requirements.map((row) => row.requirement_id)).size).toBe(matrix.requirementCount)
    expect(matrix.requirements.every((row) => Object.values(row).every((value) => typeof value === 'string' && value.trim().length > 0))).toBe(true)
  })

  it('uses synthetic fixtures that cover explicit, ambiguous, quantified and missing evidence', async () => {
    const manifest = JSON.parse(await readFile(path.join(fixtureDir, 'manifest.json'), 'utf8')) as {
      privacy: string
      coverage: { quantifiedResults: string[] }
      expectedEvidence: { confirmedFactsMustExist: string[]; mustRemainUnknown: string[] }
    }
    const resume = await readFile(path.join(fixtureDir, 'resume.md'), 'utf8')
    const jd = await readFile(path.join(fixtureDir, 'job-description.md'), 'utf8')
    const project = await readFile(path.join(fixtureDir, 'project-material.md'), 'utf8')
    const combined = `${resume}\n${jd}\n${project}`
    expect(manifest.privacy).toBe('synthetic-only')
    expect(manifest.coverage.quantifiedResults.every((item) => combined.includes(item))).toBe(true)
    expect(manifest.expectedEvidence.confirmedFactsMustExist.every((item) => combined.includes(item))).toBe(true)
    expect(resume).toContain('没有明确记录我的正式角色名称')
    expect(resume).toContain('没有建立稳定的业务结果指标')
    expect(jd).toContain('任职要求')
    expect(jd).toContain('岗位职责')
    expect(project).toContain('不得由模型补写为真实结果')
  })

  it('locks two real-record-shaped simulation histories for later comparison', async () => {
    const first = JSON.parse(await readFile(path.join(fixtureDir, 'simulation-history-a.json'), 'utf8'))
    const second = JSON.parse(await readFile(path.join(fixtureDir, 'simulation-history-b.json'), 'utf8'))
    expect(first.questions).toHaveLength(1)
    expect(second.questions).toHaveLength(1)
    expect(first.questions[0].dimensions.result_evidence).toBe('NOT_COVERED')
    expect(second.questions[0].dimensions.result_evidence).toBe('SUFFICIENT')
    expect(second.questions[0].durationMs).toBeLessThan(first.questions[0].durationMs)
    expect(second.questions[0].followUpCount).toBeLessThan(first.questions[0].followUpCount)
  })
})
