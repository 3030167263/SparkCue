// Offline evidence export. Does not invoke a provider or alter old campaigns.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'docs/qa/0.5.21/r4')
const read = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const desktop = await read('work/0.5.21/r4/regression/report.json')
const native = await read('work/0.5.21/r4/task-desktop-native/report.json'), cpu = await read('work/0.5.21/r4/cpu.json')
assert.equal(desktop.passed, true); assert.equal(desktop.results.length, 19)
assert.equal(native.passed, true); assert.deepEqual(native.errors, []); assert.equal(native.realModelQualityValidated, false)
const geometry = native.geometry.filter(row => row.scope === 'spoken-task')
assert.equal(geometry.length, 3)
for (const row of geometry) {
  assert.ok(!row.native.url.includes('surface=overlay'))
  assert.deepEqual(row.native.contentSize, [row.requested.width, row.requested.height])
}
const actualAsarSha256 = hash(await readFile(path.join(root, 'dist/win-unpacked/resources/app.asar')))
assert.equal(actualAsarSha256, desktop.packageSha256)
const unit = await readFile(path.join(root, 'work/0.5.21/r4-unit-final.log'), 'utf8')
assert.match(unit, /1148 passed/); assert.match(unit, /145 passed/)
for (const [file, sha] of Object.entries(cpu.sourceSha256)) assert.equal(hash(await readFile(path.join(root, file))), sha)
const ledger = await readFile(path.join(root, 'work/0.5.21/final40/calls.jsonl'))
assert.equal(hash(ledger), hash(await readFile(path.join(root, 'docs/qa/0.5.21/r2/calls.jsonl'))))
assert.equal(ledger.toString('utf8').trim().split(/\r?\n/u).map(JSON.parse).filter(row => row.type === 'request').length, 40)
const prior = await read('docs/qa/0.5.21/r2/acceptance.json')
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const report = { version: '0.5.21', revision: 'r4', status: 'candidate-task-scope-local-verified-real-quality-pending', accepted: false, sourceCommit, actualAsarSha256,
  modelCalls: 0, searchCalls: 0, unitTests: { passed: 1148, skipped: 2, filesPassed: 145, filesSkipped: 1, command: 'vitest run --reporter=dot --maxWorkers=1' },
  desktop: { ...desktop, nativeTaskCheck: native, nativeTaskScriptSha256: hash(await readFile(path.join(root, 'scripts/e2e-intent-strategy.mjs'))),
    note: '19组回归通过；固定主窗口编号后，以同一二进制再做专项并补拍。旧截图未覆盖。' }, cpu,
  realQuality: { status: 'not-tested-on-real-model', requiredPasses: 38, requiredCases: 40, requiredRate: .95,
    priorR2: { sourceCommit: prior.frozenSourceCommit, asarSha256: prior.actualAsarSha256, passed: prior.quality.passed, cases: 40, accepted: false },
    ledgerSha256: hash(ledger), note: 'R2固定40例已结束。原判定保持不变，不用于计算R4通过率。没有剩余授权调用。' },
  review: { done: true, scope: ['预览、请求与解码共用任务定义', '多部分问题各自权限与原编号', '过去事实与未来方法隔离', '单步段落、重复和错误标记', '模糊对象澄清', '分包边界', '漏答和辅助补齐状态', '历史与主窗口显示', '主窗口编号与真实内容尺寸'],
    remaining: ['复杂事件和指代', '隐含子问题及语义覆盖', '十档实际回答效果和聊天', '独立真实95%验收', '新版真实首字与ASR端到端测量'] },
  dataProtection: { userProfileChanged: false, asrChanged: false, previousCallsUnchanged: true, previousCandidateOverwritten: false } }
await mkdir(output, { recursive: true })
await writeFile(path.join(output, 'acceptance.json'), JSON.stringify(report, null, 2))
for (const [file, name] of [['r4-unit-final.log', 'unit-tests.txt'], ['r4-build-final.log', 'build.txt'], ['r4-core-final.log', 'focused-tests.txt']]) {
  const bytes = await readFile(path.join(root, 'work/0.5.21', file))
  await writeFile(path.join(output, name), `日志展示副本，仅清理行尾空白。原始SHA-256：${hash(bytes)}\n\n${bytes.toString('utf8').replace(/[ \t]+(?=\r?$)/gmu, '').trimEnd()}\n`)
}
for (const [file, name] of [['0521-task-1366-1.png', 'task-main.png'], ['0521-task-1366-1.25.png', 'task-main-125.png'], ['0521-task-compound.png', 'task-compound.png']]) await copyFile(path.join(root, 'work/0.5.21/r4/task-desktop-native', file), path.join(output, name))
await writeFile(path.join(root, 'docs/0.5.21-r4-verification.md'), `# R4验收记录\n\n状态：本地结构修复候选版。总任务尚未达到95%真实业务验收。\n\n## 已完成的检查\n\n- 类型检查、生产构建和x64文件夹构建通过。\n- 全量单元测试1,148项通过，2项跳过。\n- 19组桌面回归通过。固定主窗口编号后，另做同一二进制专项。实际原生内容尺寸为1366×768、1920×1080；125%缩放下也检查了内容边界。\n- 主窗口、极简面板、历史记录、热切换和辅助补齐检查通过。\n- 代码Review范围与未完成项见[结构修复说明](0.5.21-r4-structural-progress.md)。\n- 新增真实模型调用0次，搜索0次。本机协议夹具不代表模型质量。\n\n## 速度\n\n合成双问题与16段事实，10次预热后测100次：事实注册、任务定义和正文解码合计P95为${cpu.registryContractAndDecoder.p95Ms.toFixed(2)}ms。此结果不含完整Prompt、网络、模型、绘制和ASR。R4真实首字尚未测量。\n\n旧R2的可见首字中位820ms、P95为1083ms。典型组成是本地组装、发出请求、服务端首Token、等到完整可核验正文和绘制。旧数据仅用于定位方向，不是R4的成绩。\n\n## 真实质量\n\nR2固定40例仍为20/40完整通过。原账本、判定、失败原因及包均保留。R4不能沿用这些案例，也不能从本地测试推算95%。门槛仍为38/40，不降低。\n\n## 复查记录\n\n专项截图最初选到了极简面板。已固定主窗口编号，保留原证据并重新截图。没有据此声称产品闪屏根因被修复。CPU脚本首个断言误把同组团队背景排除，已修正断言；产品校验没有放宽。\n\n源码提交：${sourceCommit}。\n\nASAR SHA-256：${actualAsarSha256}。\n\n交付仅为候选版。便携包另核对全部文件、64位结构和自然启动。\n`)
console.log(JSON.stringify({ sourceCommit, actualAsarSha256, unitTests: report.unitTests, desktop: true, modelCalls: 0, accepted: false }))
