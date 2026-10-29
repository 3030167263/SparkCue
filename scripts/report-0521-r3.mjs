// Export local evidence only. No provider, search or secret-store imports.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import path from 'node:path'
const root=path.resolve(import.meta.dirname,'..'), output=path.join(root,'docs/qa/0.5.21/r3')
const read=async file=>JSON.parse(await readFile(path.join(root,file),'utf8')), hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const initialDesktop=await read('work/0.5.21/r3/regression/report.json'), cpu=await read('work/0.5.21/r3/cpu.json'), previous=await read('docs/qa/0.5.21/r2/acceptance.json')
let desktop=initialDesktop
if(!initialDesktop.passed){
 const failed=initialDesktop.results.filter(row=>row.exitCode!==0||row.timedOut)
 assert.deepEqual(failed.map(row=>row.id),['dialog']);assert.equal(initialDesktop.complete,true)
 const dialog=await read('work/0.5.21/r3/dialog-diagnosis/result-dom.json')
 assert.equal(dialog.passed,true);assert.equal(dialog.checks.length,4);assert.deepEqual(dialog.errors,[])
 desktop={...initialDesktop,passed:true,firstRunPassed:false,verificationMethod:'18组首轮通过；dialog同一二进制单项复测通过。原始失败未覆盖。',initialRun:initialDesktop,
  dialogRecheck:{...dialog,note:'首次窗口最大化等待超时未复现。仅增加失败时的状态采集，没有改变断言或等待上限。不能宣称超时根因已查明或产品已修复该项。'},
  results:initialDesktop.results.map(row=>row.id==='dialog'?{...row,exitCode:0,timedOut:false,originalExitCode:row.exitCode,verification:'same-binary-targeted-recheck',recheckReport:'dialog-diagnosis/result-dom.json'}:row)}
}
const unit=await readFile(path.join(root,'work/0.5.21/r3-unit-release.log'),'utf8')
assert.match(unit,/1128 passed/);assert.equal(desktop.passed,true);assert.equal(desktop.results.length,19)
const actualAsarSha256=hash(await readFile(path.join(root,'dist/win-unpacked/resources/app.asar')))
assert.equal(actualAsarSha256,desktop.packageSha256)
for(const [file,sha]of Object.entries(cpu.sourceSha256))assert.equal(hash(await readFile(path.join(root,file))),sha)
const previousLedger=await readFile(path.join(root,'work/0.5.21/final40/calls.jsonl'))
assert.equal(hash(previousLedger),hash(await readFile(path.join(root,'docs/qa/0.5.21/r2/calls.jsonl'))))
assert.equal(previousLedger.toString('utf8').trim().split(/\r?\n/u).map(JSON.parse).filter(row=>row.type==='request').length,40)
const sourceCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
const report={version:'0.5.21',revision:'r3',status:'candidate-local-structural-fixes-pending-task-coverage',accepted:false,actualAsarSha256,sourceCommit,
 modelCalls:0,searchCalls:0,unitTests:{passed:1128,skipped:2,filesPassed:144,filesSkipped:1,command:'vitest run --reporter=dot --maxWorkers=1'},desktop,cpu,
 realQuality:{status:'not-tested-on-real-model',requiredPasses:38,requiredCases:40,requiredRate:.95,priorR2:{sourceCommit:previous.frozenSourceCommit,asarSha256:previous.actualAsarSha256,passed:previous.quality.passed,cases:40,accepted:false},note:'原40例保持冻结。没有改判或重跑。旧版50%不能充当新版评分，也不能由本地测试推算新版通过率。'},
 review:{done:true,scope:['数字、单位、主语和否定','助词与词内字区别','分包、残句及标点','实际对话与AI稿隔离','标量字段和事件范围隔离','多部分题的事实保留','必补、可选及权限提示','辅助补齐保留gapType','原用户数据和旧协议保持'],remaining:['复杂文档中的多事件分组与指代','自然正文的子任务覆盖检查','十档最终回答效果与聊天承接','新的独立真实验收','R3真实可见首字和ASR端到端测量','一次窗口最大化等待超时未复现，原失败和单项复测分别保留']},
 dataProtection:{userProfileChanged:false,asrChanged:false,previousCallsUnchanged:true,previousCandidateOverwritten:false}}
await mkdir(output,{recursive:true})
await writeFile(path.join(output,'acceptance.json'),JSON.stringify(report,null,2))
await copyFile(path.join(root,'work/0.5.21/r3/regression/dialog/result-dom.json'),path.join(output,'dialog-first-run.json'))
await copyFile(path.join(root,'work/0.5.21/r3/dialog-diagnosis/result-dom.json'),path.join(output,'dialog-recheck.json'))
const dialogFailure=await readFile(path.join(root,'work/0.5.21/r3/regression/dialog/stderr.log'))
await writeFile(path.join(output,'dialog-first-error.txt'),`原始SHA-256：${hash(dialogFailure)}\n\n${dialogFailure.toString('utf8').replace(/[ \t]+(?=\r?$)/gmu,'').trimEnd()}\n`)
for(const [file,name]of [['r3-unit-release.log','unit-tests.txt'],['r3-build-release.log','build.txt']]){
 const bytes=await readFile(path.join(root,'work/0.5.21',file)),clean=bytes.toString('utf8').replace(/[ \t]+(?=\r?$)/gmu,'').trimEnd()
 await writeFile(path.join(output,name),`日志展示副本，仅清理行尾空白。原始SHA-256：${hash(bytes)}\n\n${clean}\n`)
}
await copyFile(path.join(root,'work/0.5.21/r3/regression/intent-strategy/0521-permission-main.png'),path.join(output,'permission-main.png'))
await copyFile(path.join(root,'work/0.5.21/r3/regression/intent-strategy/0521-concept-main.png'),path.join(output,'concept-main.png'))
await writeFile(path.join(root,'docs/0.5.21-r3-verification.md'),`# R3本地验证记录\n\n状态：结构修复候选版。总任务未验收完成。\n\n- 新增模型调用0次，搜索0次。\n- 类型检查、生产构建通过。\n- 单元测试1128项通过，2项按原条件跳过。\n- 桌面首轮18/19组通过；弹窗项同一二进制单独复测通过，共覆盖19组。首次最大化等待超时未复现，原因未确定，原失败记录保留。均使用本机协议夹具。\n- 新增权限提示、事实输入框隐藏与历史保留检查通过。\n- 完整修改与剩余问题见[结构修复进度](0.5.21-r3-structural-progress.md)。\n\n## 真实性与质量\n\nR2的固定40例仍为20例完整通过，结论不变。原证据见[R2报告](0.5.21-final40-acceptance.md)。R3没有新增独立真实案例，不能宣称达到95%。\n\n本轮保留每个事实的原句和位置。未知职责、主语变化、数字变化与否定不按相似度放行。当前事件筛选仍依赖明确原文，复杂别名和同段多事件尚需后续处理。\n\n## 性能\n\n10次预热后，100次本机测量中，事实注册与解码合计P95为${cpu.registryAndDecoder.p95Ms.toFixed(2)}ms。该指标只用于排查本地CPU开销，不是模型首字，不包含网络、绘制和ASR。R3尚无真实可见首字结果。不能沿用R2的820ms中位数或1083ms P95作为新版结果。\n\n## 复查与交付边界\n\n辅助信息补齐曾丢失新增权限类型。已修正并增加回归，避免补齐后重新出现个人事实输入框。首次完整测试发现“实时”被分词为“实＋时”引发误拦，已修正；原失败日志保留。\n\n源码提交：${sourceCommit}。\n\n当前ASAR SHA-256：${actualAsarSha256}。\n\n便携包另行检查142个运行文件、说明文件和自然启动。旧包和用户正在使用的应用不覆盖。\n`)
console.log(JSON.stringify({sourceCommit,actualAsarSha256,tests:report.unitTests,desktop:desktop.passed,modelCalls:0,accepted:false}))
