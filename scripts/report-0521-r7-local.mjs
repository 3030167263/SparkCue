// Local release evidence only. Does not call a model or read user profiles.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..'), work = path.join(root, 'work/0.5.21'), output = path.join(root, 'docs/qa/0.5.21/r7')
const json = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'))
const hash = data => createHash('sha256').update(data).digest('hex')
const desktop = await json('work/0.5.21/r7-release-regression/report.json')
assert.equal(desktop.complete, true); assert.equal(desktop.passed, true); assert.equal(desktop.results.length, 21)
assert.ok(desktop.results.find(row => row.id === 'intent-strategy').flags.includes('--introduction'))
const actualAsarSha256 = hash(await readFile(path.join(root, 'dist/r7-candidate/win-unpacked/resources/app.asar')))
assert.equal(actualAsarSha256, desktop.packageSha256)
for (const row of desktop.results) assert.equal(row.scriptSha256, hash(await readFile(path.join(root, `scripts/${row.script}.mjs`))))
const unitLog = await readFile(path.join(work, 'r7-introduction-review-full.log'), 'utf8')
const buildLog = await readFile(path.join(work, 'r7-release-build.log'), 'utf8')
assert.match(unitLog, /1318 passed \| 2 skipped/u); assert.match(buildLog, /arch=x64/u)
const executable = await readFile(path.join(root, 'dist/r7-candidate/win-unpacked/windows.software.exe'))
assert.equal(executable.readUInt16LE(executable.readUInt32LE(0x3c) + 4), 0x8664)
const r6 = await json('docs/qa/0.5.21/r6-holdout40/acceptance.json')
assert.equal(r6.calls, 40); assert.equal(r6.passed, 24); assert.equal(r6.accepted, false)
const ledgerSha256 = hash(await readFile(path.join(root, 'work/0.5.21/r6-holdout40/calls.jsonl')))
assert.equal(ledgerSha256, '1340e6ffec8eff1a1527f32e4350ebd6d8e915f1c4ab84b83de22e12b4e6609f')
const oldAsarSha256 = hash(await readFile(path.join(root, 'dist/win-unpacked/resources/app.asar')))
assert.equal(oldAsarSha256, '26cc061a513105f91a8d5032ef5d401657686c0cffa07ea5ddef969b2719741e')
const oldZipSha256 = hash(await readFile(path.resolve(root, '../../outputs/0.5.21-来源与连续口述修复-候选版-r6-20261030/SparkCue-Windows-x64-0.5.21-r6-候选版.zip')))
assert.equal(oldZipSha256, 'fc21e1be493c27a2110b55802c65fc53080b28749fc279048f37cb8c25630401')
const intent = await json('work/0.5.21/r7-release-regression/intent-strategy/report.json')
const reading = await json('work/0.5.21/r7-release-regression/continuous-reading/report.json')
assert.equal(intent.passed, true); assert.equal(intent.checks.length, 26)
assert.equal(reading.passed, true); assert.equal(reading.checks.length, 12)
await mkdir(output, { recursive: true })
const images = [
  ['opaque-panel/panel-1080.png', 'panel-dark.png'], ['opaque-panel/panel-custom-light.png', 'panel-light.png'],
  ['intent-strategy/0521-introduction-main.png', 'introduction-main.png'], ['intent-strategy/0521-introduction-missing.png', 'introduction-missing.png'],
  ['intent-strategy/0521-role-action.png', 'role-action.png'], ['intent-strategy/0521-quantity-projection.png', 'quantity.png'],
  ['continuous-reading/01-reading-settings.png', 'reading-settings.png']
]
for (const [file, name] of images) await copyFile(path.join(work, 'r7-release-regression', file), path.join(output, name))
const report = { status: 'R7本地回归通过；真实模型质量与首字尚未独立验收的候选版', accepted: false, generatedAt: new Date().toISOString(),
  softwareCommit: '1d26b44e79e0368535923689bd4fcc4312085061', actualAsarSha256, exeSha256: hash(executable),
  build: { passed: true, architecture: 'x64', source: 'work/0.5.21/r7-release-build.log' }, unit: { passed: 1318, skipped: 2 },
  desktop: { passed: true, total: 21, final: desktop, intent, reading },
  realModel: { r7Calls: 0, r7QualityValidated: false, r7FirstCharacterValidated: false, required: 38, total: 40,
    previousR6: { calls: r6.calls, passed: r6.passed, accepted: false, ledgerSha256, timings: r6.timings }, remainingR6AuxiliaryOnly: 20 },
  preserved: { r6LedgerSha256: ledgerSha256, r6AsarSha256: oldAsarSha256, r6ZipSha256: oldZipSha256 },
  review: 'docs/0.5.21-r7-review.md', paidCalls: 0, searchCalls: 0, screenshots: images.map(([, name]) => name) }
await writeFile(path.join(output, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n')
const timings = r6.timings
const text = `# R7候选版本地验收报告

## 结论

R7本地单元与桌面回归通过。R7真实模型质量和真实首字尚未验收。38/40门槛保留，不能发布为95%质量通过版。

程序版本0.5.21，64位文件夹便携版。源码基线${report.softwareCommit}。程序ASAR的SHA-256为${actualAsarSha256}。

## 本地检查

- 单元测试1318项通过，2项本地OCR集成跳过。
- 类型检查、生产构建与64位展开包生成通过。
- 同一个ASAR完成21组桌面回归。期间没有替换程序包。
- 意图、来源与口述专项26项通过；连续阅读专项12项通过。
- 覆盖实色三栏、字体与背景颜色、17项快捷键入口、阅读位置、平滑接着读、旧题版本、准备与试答、模型配置、历史与表达学习、群面、备份升级和数据恢复。
- 使用本机协议夹具和隔离profile。新增付费调用0次，联网搜索0次。没有将夹具结果计作真实模型质量。
- R6调用账本、ASAR和原ZIP哈希保持不变。

## 原R6真实结果

R6为24/40完整业务通过，未达38/40。使用40次主请求、0次辅助请求。其剩余20次只用于已约定的辅助补齐，没有转用于R7。

R6审查为助手按冻结标准逐例审查，不冒充独立人工评审。R7不能通过重算R6旧结果获得新通过率。

## 首字与耗时

以下仅为原R6文字场景。R7没有新的真实计时，不包含ASR。

|阶段|样本|中位数ms|P95 ms|
|---|---:|---:|---:|
${[['assembly','请求组装'],['dispatch','调度'],['requestToToken','发出请求到首个模型Token'],['tokenToBody','首Token到可用正文'],['paint','屏幕绘制'],['visible','可见正文首字'],['full','完整结束']].map(([key, label]) => `|${label}|${timings[key].samples}|${timings[key].median}|${timings[key].p95}|`).join('\n')}

34例有可见正文，其中22例不超过1秒。6例无正文单列，不按0毫秒计入。各段中位数来自不同分布，不能直接相加当成整条请求耗时。

主要等待在模型首Token和生成到可用正文之间。R7首条核验事实同步显示，后续事实在同一句接续，不等待辅助区。本地解码测试不含网络、模型、ASR或屏幕绘制，不能代替真实首字验收。

## 尚待验收

冻结R7后，使用新独立案例检查自然口述、问题理解、十档匹配、事实边界和聊天承接。逐例完整成功至少38/40；失败和取消计数。辅助字段完整、HTTP成功或来源没有报错，都不等于完整业务通过。

ZIP文件、EXE及ASAR校验与解压启动记录见同目录的SHA256.txt和文件校验与启动记录.json。打包启动记录生成后才是完整候选包交付记录；本报告本身不代替该记录。
`
await writeFile(path.join(root, 'docs/0.5.21-r7-verification.md'), text)
console.log(JSON.stringify({ status: report.status, actualAsarSha256, desktop: 21, unit: 1318, accepted: false, paidCalls: 0 }))
