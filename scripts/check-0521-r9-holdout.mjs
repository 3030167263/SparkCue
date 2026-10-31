// Offline integrity/preparation only. No profile, credentials or network access.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import assert from 'node:assert/strict'
import { finalFacts, finalCases, candidateName, role, jd } from './fixtures/answer-0521-r9-holdout40.mjs'
import { finalCases as r7Cases } from './fixtures/answer-0521-r7-holdout40.mjs'
import { finalCases as r6Cases } from './fixtures/answer-0521-r6-holdout40.mjs'
import { finalCases as r8Cases } from './fixtures/answer-0521-r8-holdout40.mjs'

const root = path.resolve(import.meta.dirname, '..')
const read = file => readFile(path.join(root, file))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
assert.equal(finalCases.length, 40)
assert.equal(new Set(finalCases.map(row => row.id)).size, 40)
assert.ok(finalFacts.every(text => text.trim()) && candidateName && role && jd)
for (const row of finalCases) {
  assert.match(row.id, /^r9-[a-z]+-\d+$/u)
  assert.ok(Number.isInteger(row.level) && row.level >= 1 && row.level <= 10)
  assert.ok(row.question.trim() && row.must.trim())
  assert.ok(![...r8Cases, ...r7Cases, ...r6Cases].some(prior => prior.question === row.question), 'Question reused from an earlier campaign: ' + row.id)
}
assert.deepEqual(finalCases.filter(row => row.group === 'levels').map(row => row.level), [1,2,3,4,5,6,7,8,9,10])
assert.equal(new Set(finalCases.filter(row => row.group === 'levels').map(row => row.question)).size, 1)
assert.deepEqual(Object.fromEntries([...new Set(finalCases.map(row => row.group))].map(group => [group, finalCases.filter(row => row.group === group).length])),
  { levels: 10, introduction: 4, experience: 7, fact: 4, unknown: 3, permissions: 1, chat: 5, future: 3, compound: 1, followup: 2 })
const files = [
  ['work/0.5.21/r8-holdout40/calls.jsonl', '011e130cbba169e15b3c9904f7e2acb929bc537b133cfbd2137945cafb6a4f4f'],
  ['dist/r8-candidate/win-unpacked/resources/app.asar', '4b8d42bb313d61f3168627dab221314d293f64a8d1b3da278acbd89be39d1e71'],
  ['dist/r9-candidate/win-unpacked/resources/app.asar', '2533a44e4a1d227da037789dacd438176db03c4e4dd43f6da62b08359b440def'],
  ['dist/r9-candidate/win-unpacked/windows.software.exe', 'f87cd5d61631fe48e7ab2ffaed2d03a00de67977d3df066669bab38d65b9d0a3'],
  ['../../outputs/0.5.21-来源与实际回答修复-候选版-r9-20261031/SparkCue-Windows-x64-0.5.21-r9-候选版.zip', '2205febafc98afbdd6893cbb452afda1e0ba101fe30b5a2ea076b394c3a146fd'],
  ['work/0.5.21/r7-holdout40/calls.jsonl', '1a4324a1493e2e9e3e6205f05546dc84a6148e8ea807ed22b60729d7df37932a'],
  ['work/0.5.21/r6-holdout40/calls.jsonl', '1340e6ffec8eff1a1527f32e4350ebd6d8e915f1c4ab84b83de22e12b4e6609f']
]
const integrity = []
for (const [file, expected] of files) {
  const actual = hash(await read(file)); assert.equal(actual, expected, file)
  integrity.push({ file, sha256: actual, unchanged: true })
}
assert.equal(execFileSync('git', ['diff', 'HEAD', '--', 'src'], { cwd: root, encoding: 'utf8', windowsHide: true }), '')
assert.equal(execFileSync('git', ['diff', '025b0fa3c1a91119edac44a06d290ba0328e814d', 'HEAD', '--', 'src'], { cwd: root, encoding: 'utf8', windowsHide: true }), '')
// Never infer paid-call approval from a preflight report or a previous campaign.
try { await access(path.join(root, 'work/0.5.21/r9-holdout40/calls.jsonl')); throw new Error('R9 call ledger already exists; review it before preparing a campaign') }
catch (error) { if (error.code !== 'ENOENT') throw error }
const fixtureSha256 = hash(await read('scripts/fixtures/answer-0521-r9-holdout40.mjs'))
const runnerSha256 = hash(await read('scripts/real-0521-r9-holdout40.mjs'))
const output = path.join(root, 'docs/qa/0.5.21/r9-holdout40')
await mkdir(output, { recursive: true })
const report = { status: 'prepared-not-executed', paidCalls: 0, searchCalls: 0, cases: 40, requiredPasses: 38,
  candidate: 'R9', model: 'deepseek-flash', approvedLimit: 60, primaryLimit: 40, auxiliaryLimit: 20,
  authorization: 'User explicitly approved at most60 calls for frozen R9:40 primary and up to20 auxiliary. This preflight does not send requests.',
  fixtureSha256, runnerSha256, integrity, realQualityJudgments: 'all pending',
  timingScope: 'Text question finalized to first actually painted body character; ASR excluded; unknown/permission no-body cases reported separately',
  freezeRules: ['No product edits during campaign', 'No primary retries', 'No replacing questions or criteria', 'All sent, failed, cancelled and auxiliary requests count', 'No search', 'No transfer of R6/R7 reserves'] }
await writeFile(path.join(output, 'preflight.json'), JSON.stringify(report, null, 2))
const rows = finalCases.map(row => `|${row.id}|${row.group}|${row.level}|${row.question.replaceAll('|', '｜')}|${row.must.replaceAll('|', '｜')}|未执行|`)
await writeFile(path.join(output, '固定案例与逐例标准.md'), `# R9固定40例与逐例标准\n\n未发起真实请求。所有结论为未执行。逐例标准在调用前固定，不能根据结果修改。\n\n资料为独立合成内容。来源：${finalFacts.join('\n\n')}\n\n岗位：${role}\n\nJD：${jd}\n\n本人实际纠正及追问上下文另见案例脚本，不能用AI稿替代。\n\n|案例|类别|档位|问题|完整通过标准|结果|\n|---|---|---:|---|---|---|\n${rows.join('\n')}\n\n首字从本题文字定稿计时到实际绘制的首个正文字符。分别报告有正文样本、完整通过且有正文样本，以及允许无正文的缺口样本。不能将辅助标题或快但错误的句子算作质量通过。每例还须检查错误、来源、必要缺口及可直接口述的完整性；这些要求不因表格缩写而免除。\n`)
console.log(JSON.stringify({ status: report.status, cases: report.cases, paidCalls: 0, fixtureSha256, runnerSha256 }))
