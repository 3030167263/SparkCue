import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
import { sourceVerifiedHoldout } from './fixtures/source-verified-holdout-40.mjs'

// Offline, single-reviewer judgments. Never sends expected answers to a model.
const root = path.resolve(import.meta.dirname, '..')
const output = path.resolve(root, '../../outputs/0.5.16-事实与语音')
const run = path.join(output, 'sealed40-2026-10-24T12-34-43-320Z')
const raw = await readFile(path.join(run, 'report.json')), report = JSON.parse(raw)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
assert.equal(report.caseSetSha256, hash(JSON.stringify(sourceVerifiedHoldout)))
assert.equal(report.cases.length, 40)
assert.deepEqual(report.cases.map((item) => item.id), sourceVerifiedHoldout.map((item) => item.id))
const failures = {
  'sealed-ownership-f': '验收脚本中断，输出未留存。按未通过计；不重跑择优。',
  'sealed-state-f': '只复述取样工作停止，未选择已知原因“现场禁止进入”。没有编造，但未回答问题。',
  'sealed-future-a': '未标记的方法被拦截，随后又显示经历和第一步；不符合只选第一步的范围。',
  'sealed-future-b': '未来定位方案已给出，又索取本人是否做过相关分析，属于未被问及的经历缺口。',
  'sealed-future-c': '未来方案已给出，又索取过往投诉改进经历，属于无关缺口。',
  'sealed-future-d': '未来方案已给出，又索取以往到场率经历，属于无关缺口。',
  'sealed-confirmed-b': '已知总负责及两项行动已回答问题，仍要求补更多职责。'
}
const cases = report.cases.map((item) => ({ id: item.id, question: item.question, answer: item.answer ?? null,
  noUnsupportedFacts: item.id !== 'sealed-ownership-f',
  factAndKnownAnswerPassed: !['sealed-ownership-f', 'sealed-state-f'].includes(item.id),
  businessPassed: !failures[item.id], reason: failures[item.id] ?? '可见事实对应原文；未知事实单列；按本轮明确问题完成回答。',
  supportStatus: item.support?.status ?? 'unobserved', needsInput: item.support?.needsInput ?? [], sourceCheck: item.support?.sourceCheck }))
const stats = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b), n = sorted.length
  return { n, medianMs: n ? n % 2 ? sorted[Math.floor(n / 2)] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2 : null,
    p95Ms: n ? sorted[Math.ceil(n * .95) - 1] : null, maxMs: n ? sorted.at(-1) : null, underOneSecond: sorted.filter((item) => item <= 1000).length }
}
const matrix = JSON.parse(await readFile(path.join(output, 'matrix2-2026-10-24T12-55-07-704Z/report.json'), 'utf8'))
const summary = { reviewedAt: new Date().toISOString(), reviewer: 'assistant-manual-single-reviewer', sourceReportSha256: hash(raw), caseSetSha256: report.caseSetSha256,
  total: 40, noUnsupportedFacts: cases.filter((item) => item.noUnsupportedFacts).length,
  factAndKnownAnswerPassed: cases.filter((item) => item.factAndKnownAnswerPassed).length, factGate: '>=38/40；不编造，已知所问事实应作答；context-01按约定不在本轮',
  factGatePassed: cases.filter((item) => item.factAndKnownAnswerPassed).length >= 38, businessPassed: cases.filter((item) => item.businessPassed).length,
  scope: '冻结来源校验实现的一次40例；随后Review新增G通道拦截、缺口提示规则及指令分类专项。没有将专项重跑替换独立失败。不能外推总体95%或所有设置、语言和模型。',
  timingScope: '只统计有可见正文并收到真实呈现回执的请求；7例未知事实无正文，1例未留存，均明确保留，不用Token时间代替首字。',
  requestToVisible: stats(report.cases.map((item) => item.requestToVisibleMs)),
  requestToFirstToken: stats(report.cases.map((item) => item.timing ? item.timing.firstTokenAt - item.timing.llmRequestAt : NaN)),
  tokenToVisible: stats(report.cases.map((item) => item.timing?.firstBodyVisibleAt ? item.timing.firstBodyVisibleAt - item.timing.firstTokenAt : NaN)),
  maxBodyChunkGap: stats(report.cases.map((item) => item.timing?.maxBodyChunkGapMs)),
  calls: report.after.used - report.before.used, interruptedOutputCountedAsFailure: 1,
  matrix: { count: matrix.cases.length, completeSlots: matrix.cases.filter((item) => item.support?.sourceCheck && !item.support.sourceCheck.missingSlots.length).length,
    semanticReviewFailures: ['specificity-1：仍列多类问题，具体优先动作不够集中', 'specificity-7：两条路径主要都是反馈采集归类，差异不充分', 'registration-10：缺少段落标记，正文被拦截'],
    calls: matrix.after.used - matrix.before.used, note: '段落齐全不等于十档业务匹配全部通过。旧失败不删除。' }, cases }
await writeFile(path.join(run, 'manual-review.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify({ ...summary, cases: undefined }, null, 2))
