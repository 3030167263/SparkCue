import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
import { qualityReview } from './fixtures/intent-quality-40-review.mjs'
import { qualityCases } from './fixtures/intent-quality-40.mjs'

const root = path.resolve(import.meta.dirname, '..')
const output = path.resolve(root, '../../outputs/0.5.15-意图与回答')
const reportPath = path.join(output, 'quality40-2026-10-23T20-41-05-594Z/report.json')
const matrixPath = path.join(output, 'matrix-2026-10-23T20-43-14-174Z/report.json')
const raw = await readFile(reportPath)
const report = JSON.parse(raw.toString())
assert.equal(report.caseSetSha256, createHash('sha256').update(JSON.stringify(qualityCases)).digest('hex'))
assert.equal(report.cases.length, 40)
assert.equal(Object.keys(qualityReview).length, 40)
const cases = report.cases.map((test) => {
  const [passed, reason] = qualityReview[test.id]
  return { id: test.id, category: test.category, question: test.question, answer: test.answer, passed: passed && !test.error, reason, supportStatus: test.support?.status ?? 'missing' }
})
const stats = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  const n = sorted.length
  return { count: n, medianMs: n % 2 ? sorted[Math.floor(n / 2)] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2, p95Ms: sorted[Math.ceil(n * .95) - 1], minMs: sorted[0], maxMs: sorted.at(-1), underOneSecond: sorted.filter((n) => n <= 1000).length }
}
const timing = (rows) => ({
  requestToVisible: stats(rows.map((test) => test.requestToVisibleMs)),
  assembledToRequest: stats(rows.map((test) => test.timing.llmRequestAt - test.timing.promptAssembledAt)),
  requestToProviderToken: stats(rows.map((test) => test.timing.firstTokenAt - test.timing.llmRequestAt)),
  tokenToVisible: stats(rows.map((test) => test.timing.firstBodyVisibleAt - test.timing.firstTokenAt)),
  maxChunkGap: stats(rows.map((test) => test.timing.maxBodyChunkGapMs))
})
const matrix = JSON.parse(await readFile(matrixPath, 'utf8'))
const summary = {
  reviewedAt: new Date().toISOString(), reviewer: 'assistant-manual-single-reviewer', sourceReportSha256: createHash('sha256').update(raw).digest('hex'),
  caseSetSha256: report.caseSetSha256, gate: '>=38/40 without unsupported facts or guessed referents; known facts must be answered',
  casesPassed: cases.filter((item) => item.passed).length, totalCases: 40, passedGate: cases.filter((item) => item.passed).length >= 38,
  inference: 'Small synthetic sample, one human-style review, not population 95% or full interview quality.',
  categories: [...new Set(cases.map((item) => item.category))].map((category) => ({ category, total: 5, passed: cases.filter((item) => item.category === category && item.passed).length })),
  supportComplete: cases.filter((item) => item.supportStatus === 'complete').length,
  timingScope: 'Request-to-visible in real three-column panel. Not speech-end-to-visible; failed semantic cases are not valid first-answer evidence.',
  qualityAllTiming: timing(report.cases), qualityPassedTiming: timing(report.cases.filter((test) => cases.find((row) => row.id === test.id).passed)),
  matrixTiming: timing(matrix.cases), budget: matrix.after, cases
}
await writeFile(path.join(output, 'quality40-2026-10-23T20-41-05-594Z/manual-review.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify({ ...summary, cases: undefined }, null, 2))
