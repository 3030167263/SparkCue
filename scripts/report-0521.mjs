import { readFile, readdir, mkdir, writeFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve(import.meta.dirname,'..'), output=path.join(root,'docs/qa/0.5.21')
await mkdir(output,{recursive:true})
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const unit=await readFile(path.join(root,'work/0.5.21/unit-tests-serial.log'),'utf8')
assert.match(unit,/1082 passed/)
const desktop=JSON.parse(await readFile(path.join(root,'work/0.5.21/regression-delivery/report.json'),'utf8'))
assert.equal(desktop.passed,true);assert.equal(desktop.results.length,19)
const asarSha256=sha(await readFile(path.join(root,'dist/win-unpacked/resources/app.asar')))
assert.equal(asarSha256,desktop.packageSha256)
const ledger=await readFile(path.join(root,'work/0.5.21/real/calls.jsonl'),'utf8')
const modelCalls=ledger.trimEnd().split('\n').map(JSON.parse).filter(row=>row.type==='request').length
assert.equal(modelCalls,50)
const phases=[]
for(const [phase,relative] of [['initial','real'],['protocol-repair','real/v2'],['clause-repair','real/v3']]){
 const folder=path.join(root,'work/0.5.21',relative),manifest=JSON.parse(await readFile(path.join(folder,'manifest.json'),'utf8'))
 const rows=[]
 for(const name of await readdir(folder)) if(/^(?:intro|concept|chat|boundary)-\d+\.json$/u.test(name)){
  const row=JSON.parse(await readFile(path.join(folder,name),'utf8'))
  // All test materials are synthetic. No encrypted key file or Local State is exported.
  rows.push({id:row.id,question:row.question,kind:row.kind,level:row.level,answer:row.answer,error:row.error,support:row.support,trace:row.trace,timings:row.timings,elapsedMs:row.elapsedMs,callsUsed:row.callsUsed})
 }
 phases.push({phase,asarSha256:manifest.asarSha256,rows})
}
const latest=phases.at(-1).rows
const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]
const timingRows=latest.map(row=>{
 const t=row.timings.find(item=>item.firstBodyVisibleAt)??row.timings.at(-1)
 return {id:row.id,contextMs:t.promptAssembledAt-t.questionFinalizedAt,sendPreparationMs:t.llmRequestAt-t.promptAssembledAt,modelFirstTokenMs:t.firstTokenAt-t.llmRequestAt,checkedBodyWaitMs:t.firstBodyCharacterAt-t.firstTokenAt,parsedBodyMs:t.firstBodyCharacterAt-t.questionFinalizedAt,...(t.firstBodyVisibleAt?{visibleBodyMs:t.firstBodyVisibleAt-t.questionFinalizedAt}:{}),fullMs:t.fullResponseAt-t.questionFinalizedAt}
})
const policy=JSON.parse(await readFile(path.join(root,'work/0.5.21/policy/report.json'),'utf8'))
const report={version:'0.5.21',status:'candidate-pending-real-quality-acceptance',accepted:false,actualAsarSha256:asarSha256,unitTests:{passed:1082,skipped:2,testFilesPassed:141,command:'vitest run --reporter=dot --maxWorkers=1',earlierFailure:'同一个持久化预算测试在并行运行时两次超过5秒。原始日志保留。串行全量通过。未放宽断言或测试超时。'},desktop,policy:{...policy,rows:policy.rows.length},modelCalls,searchCalls:0,realQuality:{requiredRate:.95,latestTestedCases:latest.length,finalBinaryTested:false,completed40CaseGate:false,notes:'真实复验发现误拦后继续修正。最终二进制未再调用模型；不能把旧构建的13例或本地40例当作最终40例通过。'},timing:{source:'13例真实文本请求；不是ASR端到端',count:timingRows.length,parsedMedianMs:percentile(timingRows.map(row=>row.parsedBodyMs),.5),parsedP95Ms:percentile(timingRows.map(row=>row.parsedBodyMs),.95),visibleSamples:timingRows.filter(row=>row.visibleBodyMs!==undefined).length,oneSecondGatePassed:false,note:'极简阅读器保护旧稿阅读位置，测试没有对每轮显式切到新稿。只有2例记录到正文呈现。不能用解析首字替代可见首字。',rows:timingRows},review:{completed:true,areas:['事实主语/数字/否定与来源位置','协议旧版兼容与默认规则迁移','分包/逗号分句/小数点/衔接词','预览、正式生成和请求记录一致','权限切换与实时参数不互相覆盖','个人正文与辅助说明分离','多模型对比上下文冻结','凭据不进入方案或报告'],remaining:['最终版40例独立真实质量复验','正文可见首字完整样本复测','专业问题分类依赖规则，仍需独立案例覆盖模糊表达','个人经历的语义改写受限，范围外表达仍可能进入辅助区而不进入正文']},phases}
await writeFile(path.join(output,'acceptance.json'),JSON.stringify(report,null,2))
await writeFile(path.join(output,'calls.jsonl'),ledger)
await copyFile(path.join(root,'work/0.5.21/unit-tests-serial.log'),path.join(output,'unit-tests.log'))
for(const name of ['0521-concept-main.png','0521-concept-panel.png']) await copyFile(path.join(root,'work/0.5.21/regression-delivery/intent-strategy',name),path.join(output,name))
await writeFile(path.join(root,'docs/0.5.21-acceptance.md'),`# 0.5.21 验收记录\n\n状态：候选版。95%真实质量门槛尚未完成。\n\n- 类型检查、生产构建通过。\n- 单元测试：1082通过，2跳过。\n- 桌面回归：19组通过，均使用本机协议夹具。\n- 本地40组规则与口述输出检查通过；不是40次真实模型验收。\n- 本轮真实请求：50/50。搜索：0。原失败结果与调用账本保留。\n- 修正过程中，最后一批真实复验覆盖13例。最终候选版包含后续本地修正，未再调用模型。不能宣布达到95%。\n\n## 首字时间\n\n13例真实文本请求中，解析后正文首字中位数${report.timing.parsedMedianMs}ms，P95为${report.timing.parsedP95Ms}ms。两例记录到了正文实际呈现。样本不足，不能宣布可见首字P95小于1秒。\n\n时间包括：资料与规则组装、发送前准备、网络和模型首Token等待、正文分句校验、界面绘制。逐例数据在acceptance.json。不能把各阶段中位数相加当成总中位数。\n\n本轮没有测试ASR。上述数据不包含语音采集、识别和判定提问结束的时间。\n\n## 仍需完成\n\n固定40例真实复验，独立检查可照读、事实边界、切题、十档差异与聊天承接。部分完成不算成功。可见首字时间需要每轮选中新稿后测量。保持95%门槛，不用平均分抵消某类失败。\n\n## 数据保护\n\n没有覆盖用户资料、当前运行的0.5.20或历史失败记录。没有安装CUDA或重建ASR环境。报告只包含合成材料和脱敏请求。上午面试的主文件与备份存在差异，本轮读取最新备份定位问题，没有擅自恢复。\n`)
console.log(JSON.stringify({status:report.status,modelCalls,latestCases:latest.length,asarSha256,parsedMedianMs:report.timing.parsedMedianMs,parsedP95Ms:report.timing.parsedP95Ms}))
