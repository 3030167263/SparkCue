import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), qa = path.join(root, 'docs/qa/0.5.20')
const json = async (name) => JSON.parse(await readFile(path.join(root, name), 'utf8'))
const hash = async (name) => createHash('sha256').update(await readFile(path.join(root, name))).digest('hex')
const initial = await json('work/0.5.20/real/report-1793082449245.json')
const revised = await json('work/0.5.20/real/revalidation-v2/report-1793100771443.json')
const desktop = await json('work/0.5.20/delivery-recovery-v2/report.json')
assert.equal(desktop.passed, true); assert.equal(desktop.complete, true)
const currentAsar = await hash('dist/win-unpacked/resources/app.asar'); assert.equal(desktop.packageSha256, currentAsar)
const ledger = (await readFile(path.join(root, 'work/0.5.20/real/calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
assert.equal(ledger.filter((row) => row.type === 'request').length, 80)
const sourceRecord = async (name, report) => ({ file: name, sha256: await hash(name), testedAsarSha256: report.asarSha256 })
const quantile = (rows, p) => [...rows].sort((a, b) => a - b)[Math.max(0, Math.ceil(rows.length * p) - 1)]
const cleanReplacement = ({ id, model, elapsedMs, phase, success, within10s, reason, original, next, sourceHash }) => ({ id, model, elapsedMs, phase, success, within10s, reason, question: original.question, replacement: next.question, dimensionRetained: original.dimension === next.dimension, sourcesRetained: JSON.stringify(original.sourceIds) === JSON.stringify(next.sourceIds), sourceHash })
const cleanPractice = ({ id, question, answer, elapsedMs, grade, reference, gradeModel, answerModel }) => ({ id, question: question.question, answer, elapsedMs, gradeModel, answerModel, grade: { phase: grade.phase, result: grade.result, error: grade.error, contentReview: id === 'followup-08' ? '最后建议把未确认的独立主导经历写成待补强方向。最新代码已拦截此类新评分；未重写历史。' : '评价针对本次作答；建议不视为本人已做事实。' }, reference: { phase: reference.phase, error: reference.error, safeText: reference.text, rejectedClaims: reference.rejectedClaims ?? [], needsInput: reference.support?.needsInput ?? [] } })
const report = { version: '0.5.20', status: 'candidate-business-gates-not-passed', actualAsarSha256: currentAsar,
  modelCallsUsed: 80, modelCallsLimit: 80, newSearchCalls: 0, authorization: ledger.filter((row) => row.type === 'campaign' || row.type === 'authorization'), ledgerSha256: await hash('work/0.5.20/real/calls.jsonl'),
  unit: { command: 'npx vitest run --maxWorkers=3 --testTimeout=20000', passed: 1059, skipped: 2 },
  desktopRegression: desktop, sourceEvidence: [await sourceRecord('work/0.5.20/real/report-1793082449245.json', initial), await sourceRecord('work/0.5.20/real/revalidation-v2/report-1793100771443.json', revised)],
  initial: { replacements10s: initial.replacementPassed10s, replacementCount: initial.replacements.length, practicesComplete: initial.practiceCompleted, practiceCount: initial.practices.length },
  revalidation: { testedAsarSha256: revised.asarSha256, isFinalPackage: revised.asarSha256 === currentAsar, replacements: revised.replacements.map(cleanReplacement), practices: revised.practices.map(cleanPractice), replacements10s: revised.replacementPassed10s, replacementCount: 20, referenceComplete: revised.practiceCompleted, gradeStructurallyComplete: revised.practices.filter((row) => row.grade.phase === 'complete').length, gradeContentReviewPassed: 9, totalPractices: 10, latencyMs: { allReplacementMedian: quantile(revised.replacements.map((row) => row.elapsedMs), .5), allReplacementP95: quantile(revised.replacements.map((row) => row.elapsedMs), .95), successfulReplacementMax: Math.max(...revised.replacements.filter((row) => row.success).map((row) => row.elapsedMs)) } },
  postRevalidationFixes: ['多备选题只采用第一道，原维度和来源保留', '旧方案只兼容明确未来建议的格式，未确认过去事实仍拦截', '新评分拦截未知短板推断', 'Windows Prompt配置写入使用有界原子替换重试'],
  postFixRealCalls: 0, latestCloudQualityValidated: false, recordedReplacementReplayPassed: '3/3，本地真实响应回放，不计真实速度通过', unresolved: ['最终代码未完成新的20次真实换题速度复验', '最终参考回答与评分规则未完成新的10组真实质量复验', '原部分模型输出仍含未确认个人断言，程序会保留有效内容并提示失败，不冒充完整成功'] }
await mkdir(qa, { recursive: true }); await writeFile(path.join(qa, 'acceptance.json'), JSON.stringify(report, null, 2))
const lines = ['# SparkCue 0.5.20 验收记录', '', '**结论：候选版。源码、构建和桌面流程完成；真实业务验收未全部通过。**', '',
  `真实调用累计80/80次。初始40次保留，追加35次和5次已分别记录。新增搜索0次。最终修正后没有继续调用模型。`, '',
  '## 真实测试', '', '| 测试 | 实际结果 | 结论 |', '|---|---|---|', `| 首轮20次换题 | ${initial.replacementPassed10s}/20次在10秒内成功 | 未通过 |`, '| 修正版20次换题 | 17/20成功；3次返回多道备选题被拒绝 | 未通过20/20门槛 |', '| 10组评分 | 10/10结构完整；逐例内容复核9/10 | 一处未知短板推断，已加强新评分检查 |', '| 10组参考回答 | 0/10完整通过来源核验；部分安全正文保留 | 未通过 |', '',
  `修正版换题点击至保存并显示：中位数${report.revalidation.latencyMs.allReplacementMedian}ms，P95 ${report.revalidation.latencyMs.allReplacementP95}ms。成功项最慢${report.revalidation.latencyMs.successfulReplacementMax}ms。失败项不算速度通过。`, '',
  '换题已取消完整准备提示词，使用独立模型和短请求，并关闭不必要的思考。耗时包含点击、设置持久化、模型请求、完整题目返回、校验、保存和页面显示。本地9.5秒发出中止，10秒内没有合格新题就保留原题。', '',
  '## 已做修正与证据边界', '',
  '3条真实换题失败响应分别包含4、5、4道备选题。最新代码只核验第一道，不让额外备选题导致整次失败。本地响应回放3/3通过。没有把本地回放当成新的真实20/20。', '',
  '参考回答失败同时涉及格式和内容：模型把来源编号嵌在普通段落里，或没有给未来建议加标记；部分内容还推断本人职责、动机或短板。最新代码兼容明确未来建议的格式，仍要求个人事实使用真实片段。新评分增加未知短板检查。最终规则没有剩余预算做新一轮云端质量验证。', '',
  '长材料问题已按本题取相关片段，并显示发送范围。完整资料不删除。评分成功而参考失败时，评分和输入保留。', '',
  '## 本地与桌面', '', 'TypeScript与生产构建通过。全量单测1059通过、2项OCR测试跳过。19组展开包桌面回归通过，其中9组在测试入口显式显示并刷新自己的窗口后重测通过；原失败记录保留。该入口不改变产品启动逻辑，不能代替便携包自动显示主窗口的单独验证。初次表达学习回归出现Windows原子替换EPERM；复用有界重试后重新执行回归。旧失败截图保留在工作目录。', '',
  '覆盖：逐题输入、重复作答、独立评分与参考回答、切页恢复、换题取消与历史、资料过期、备份恢复、正式面试交接、模型设置、表达学习、群面、极简面板及窗口布局。1366×768、1920×1080、125%缩放与明暗主题无新增横向溢出或根层长滚动。UI截图使用本机协议夹具，不能证明云端回答质量。', '',
  '## 逐例换题', '', '| 案例 | 耗时ms | 结果 | 本次原因 |', '|---|---:|---|---|', ...revised.replacements.map((row) => `| ${row.id} | ${row.elapsedMs} | ${row.within10s ? '通过' : '失败'} | ${row.reason || '维度与来源保留，已保存并显示'} |`), '',
  '## 逐例试答', '', '| 案例 | 分数 | 评分结构 | 参考回答 |', '|---|---:|---|---|', ...revised.practices.map((row) => `| ${row.id} | ${row.grade.result?.score ?? '—'} | ${row.grade.phase}${row.id === 'followup-08' ? '，内容复核有问题' : ''} | ${row.reference.phase} |`), '',
  '完整逐例分数、理由、原句、建议及失败原因见 `逐例验收数据.json`。各次旧失败记录与结果均未覆盖。', '', '## 未解决项', '', ...report.unresolved.map((row) => `- ${row}`), '', '19/20、20/20和完整参考回答的标准均未降低。本版本不能标为业务验收通过版。']
await writeFile(path.join(root, 'docs/0.5.20-acceptance.md'), lines.join('\n') + '\n')
console.log(JSON.stringify({ status: report.status, actualAsarSha256: currentAsar, modelCallsUsed: 80, replacements10s: revised.replacementPassed10s, referencesComplete: revised.practiceCompleted }))
