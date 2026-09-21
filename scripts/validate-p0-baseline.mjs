import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const p0Dir = path.join(projectDir, 'docs', 'p0')
const fixtureDir = path.join(p0Dir, 'fixtures')

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

const requiredMatrixFields = [
  'requirement_id', 'phase', 'requirement', 'source', 'baseline_assessment', 'current_status',
  'existing_implementation', 'target_data_structure', 'implementation_location', 'UI_entry',
  'unit_test', 'integration_test', 'E2E_test', 'real_world_validation', 'acceptance_evidence', 'final_status'
]
const expectedCounts = {
  GLOBAL: 14, P0: 9, P1: 21, P2: 17, P3: 26, P4: 16, P5: 18,
  P6: 16, P7: 31, P8: 24, P9: 18, P10: 26, E2E: 31, DONE: 14
}

const matrix = JSON.parse(await readFile(path.join(p0Dir, 'requirement-traceability.json'), 'utf8'))
assert(matrix.requirementCount === 281, `需求总数应为 281，实际为 ${matrix.requirementCount}`)
assert(JSON.stringify(matrix.counts) === JSON.stringify(expectedCounts), '各阶段需求计数与 Phase 0 锁定值不一致')
const ids = new Set()
for (const row of matrix.requirements) {
  assert(!ids.has(row.requirement_id), `需求编号重复：${row.requirement_id}`)
  ids.add(row.requirement_id)
  for (const field of requiredMatrixFields) assert(typeof row[field] === 'string' && row[field].trim(), `${row.requirement_id} 缺少 ${field}`)
  assert(matrix.statusVocabulary.includes(row.current_status), `${row.requirement_id} current_status 非法`)
  assert(matrix.statusVocabulary.includes(row.final_status), `${row.requirement_id} final_status 非法`)
  assert(matrix.baselineAssessmentVocabulary.includes(row.baseline_assessment), `${row.requirement_id} baseline_assessment 非法`)
}
assert(matrix.requirements.filter((row) => ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9'].includes(row.phase)).every((row) => row.current_status === 'VERIFIED'), 'Phase 0～Phase 9 仍有未验证需求')
assert(matrix.requirements.filter((row) => !['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9'].includes(row.phase)).every((row) => row.current_status !== 'VERIFIED'), 'Phase 10 以后不得在 Gate 前提前标记 VERIFIED')

const manifest = JSON.parse(await readFile(path.join(fixtureDir, 'manifest.json'), 'utf8'))
assert(manifest.privacy === 'synthetic-only', '验收资料必须明确为纯合成数据')
assert(manifest.histories.length === 2, '必须固定两场模拟历史')
assert(manifest.acceptancePath.length === 12, 'Phase 0 主业务路径必须包含锁定的 12 个步骤')
for (const relativePath of [
  ...Object.values(manifest.documents),
  ...manifest.histories
]) await access(path.join(fixtureDir, relativePath))

const resume = await readFile(path.join(fixtureDir, manifest.documents.resume), 'utf8')
const jd = await readFile(path.join(fixtureDir, manifest.documents.jobDescription), 'utf8')
const project = await readFile(path.join(fixtureDir, manifest.documents.projectMaterial), 'utf8')
const combined = `${resume}\n${jd}\n${project}`
for (const value of manifest.expectedEvidence.confirmedFactsMustExist) assert(combined.includes(value), `固定资料缺少可确认事实：${value}`)
for (const value of manifest.coverage.quantifiedResults) assert(combined.includes(value), `固定资料缺少量化覆盖：${value}`)
assert(resume.includes('没有明确记录我的正式角色名称'), '固定资料缺少模糊角色场景')
assert(resume.includes('没有建立稳定的业务结果指标'), '固定资料缺少结果缺失场景')
assert(jd.includes('任职要求') && jd.includes('岗位职责'), '固定 JD 缺少明确要求或职责推断来源')
assert(project.includes('不得由模型补写为真实结果'), '项目资料缺少事实边界')

for (const historyFile of manifest.histories) {
  const history = JSON.parse(await readFile(path.join(fixtureDir, historyFile), 'utf8'))
  assert(history.fixtureVersion === 1 && history.questions.length > 0, `${historyFile} 不是有效模拟历史`)
  for (const question of history.questions) {
    assert(question.actualAnswer.trim(), `${historyFile} 缺少真实回答文本`)
    assert(Number.isFinite(question.durationMs), `${historyFile} 缺少回答时长`)
    assert(Number.isInteger(question.followUpCount), `${historyFile} 缺少追问次数`)
  }
}

const packageJson = JSON.parse(await readFile(path.join(projectDir, 'package.json'), 'utf8'))
assert(packageJson.version === '0.5.5', `升级前基线必须是 0.5.5，实际为 ${packageJson.version}`)
const allFixtureText = [resume, jd, project, JSON.stringify(manifest)].join('\n')
assert(!/sk-[A-Za-z0-9_-]{20,}/u.test(allFixtureText), '验收资料疑似包含明文 API Key')

process.stdout.write(JSON.stringify({
  passed: true,
  version: packageJson.version,
  requirements: matrix.requirementCount,
  phase0Verified: matrix.counts.P0,
  phase1Verified: matrix.counts.P1,
  phase2Verified: matrix.counts.P2,
  e2eSteps: matrix.counts.E2E,
  completionGates: matrix.counts.DONE,
  fixtures: 5
}, null, 2))
