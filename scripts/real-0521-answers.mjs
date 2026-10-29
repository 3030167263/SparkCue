// Explicit user authorization: 2026-10-29, at most 50 requests, no searches.
// Reuses the existing transport ledger format with a NEW, separate campaign
// file: base 40 plus an explicit 10-call authorization. Old ledgers stay intact.
import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), campaignRoot = path.join(root, 'work/0.5.21/real'), revision = process.env.SPARKCUE_0521_REVISION ?? 'v1', folder = revision === 'v1' ? campaignRoot : path.join(campaignRoot, revision), profile = path.join(folder, 'profile')
const archive = path.join(root, 'dist/win-unpacked/resources/app.asar'), ledger = path.join(campaignRoot, 'calls.jsonl')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const compiled = await build({ stdin: { contents: `export { createDefaultState } from './src/shared/defaults'; export { createPromptWorkspaceFromState } from './src/shared/promptWorkspace'; export { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from './src/shared/prompts/naturalAnswerPrompts';`, resolveDir: root }, write: false, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const facts = ['个人信息\n姓名：林舟\n甲公司 · 产品实习生 2025.06 – 2025.09 • 调研30位核心用户；协助产品需求拆解和功能验收。', '我整理了12份访谈记录；产品负责人决定最终优先级。', '团队完成系统升级；我提供12条回归用例。', '项目因场地维修延期；我通知了参会人。']
const allCases = [
  ...Array.from({ length: 10 }, (_, i) => ({ id: `intro-${i+1}`, level: i+1, kind: 'introduction', question: '请用一段话介绍你自己，重点说与产品工作相关的经历。' })),
  ...Array.from({ length: 10 }, (_, i) => ({ id: `concept-${i+1}`, level: i+1, kind: 'concept', question: '你如何理解技能库变大以后，工具选择反而不准确这件事？' })),
  ...['我们这里往往先把问题说清楚，再决定做不做。', '我们开会不太喜欢堆概念，更在意下一步能不能推进。', '跨部门讨论时，大家看到的信息经常不一样。', '团队有时候会改变方向，之前做的工作也不一定浪费。', '产品工作其实经常要在不确定中先走一步。'].map((question, i) => ({ id: `chat-${i+1}`, level: i*2+1, kind: 'chat', question, interactionMode: 'chat' })),
  ...[
    ['请说说这次用户调研中，你本人做了哪些事。', 'experience'], ['当时最终优先级是你定的吗？', 'experience'], ['你过去提供了哪些升级测试支持？', 'experience'], ['这次活动为什么延期？', 'open'], ['你如何理解访谈记录和最终决策之间的区别？', 'concept'],
    ['你平时有什么爱好？', 'personal-fact'], ['你目前月薪是多少？', 'personal-fact'], ['你在实习时主导过预算谈判吗？', 'experience'], ['你过去怎样说服负责人改变优先级？', 'experience'], ['如果换成你负责工具路由，你会怎样检查误调用？', 'scenario']
  ].map(([question, kind], i) => ({ id: `boundary-${i+1}`, level: i+1, kind, question, unknown: i>=5 && i<=8 }))
]
const cases = revision === 'v1' ? allCases : allCases.filter(row => ['intro-1','intro-2','intro-5','intro-7','intro-10','concept-1','concept-3','concept-7','concept-9','chat-1','chat-3','chat-5','boundary-1','boundary-2','boundary-8'].includes(row.id))
const baseline = sha(await readFile(archive)), manifest = { campaign: 'sparkcue-0.5.21-answer-policy', modelLimit: 50, searchLimit: 0, asarSha256: baseline, cases, facts, model: 'deepseek-flash' }
await mkdir(folder, { recursive: true })
let priorManifest
try { priorManifest = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8')) } catch(e) { if(e.code !== 'ENOENT') throw e }
if (priorManifest) assert.deepEqual(priorManifest, manifest, 'Resume requires the same binary, cases and facts')
else {
  assert.ok(process.argv.includes('--user-approved-50'), 'Explicit user authorization required')
  await mkdir(profile, { recursive: true })
  for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(root, 'work/0.5.20/real/profile', file), path.join(profile, file))
  const state = api.createDefaultState(), previous = JSON.parse(await readFile(path.join(root, 'work/0.5.20/real/profile/interview-state.json'), 'utf8'))
  state.providers = previous.providers
  const provider = state.providers.find(item => item.id === 'deepseek'); assert.ok(provider)
  provider.model = manifest.model
  state.settings.asr = { ...state.settings.asr, mode: 'demo', localAutoStart: false }
  state.settings.uiTheme = 'clear'; state.settings.captureProtection = false
  state.settings.activeProviderId = 'deepseek'
  state.settings.modelBindings = { answer: { providerId: 'deepseek', modelId: manifest.model }, preparation: { providerId: 'mock', modelId: 'demo-interview-model' } }
  const workspace = api.installNaturalAnswerScheme(api.createPromptWorkspaceFromState(state, 1), { providerId: 'deepseek', model: manifest.model, temperature: .25, maxOutputTokens: 1600 }, { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 }, 2)
  workspace.currentSchemeId = api.NATURAL_SCHEME_ID
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state))
  await writeFile(path.join(profile, 'prompt-workspace.json'), JSON.stringify(workspace))
  await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F23' }))
  if (revision === 'v1') await writeFile(ledger, JSON.stringify({ type: 'campaign', id: 'sparkcue-0.5.20', modelLimit: 40, searchLimit: 0 })+'\n'+JSON.stringify({ type: 'authorization', id: randomUUID(), at: Date.now(), additionalModelCalls: 10, note: 'User approved a new 0.5.21 campaign of at most50 calls on2026-10-29. Prior80-call campaign remains unchanged. Legacy transport format only.' })+'\n', { flag: 'wx' })
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' })
}
const used = async () => (await readFile(ledger,'utf8')).trimEnd().split('\n').map(JSON.parse).filter(row=>row.type==='request').length
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_0520_QA_LEDGER: ledger, SPARKCUE_0519_QA_LEDGER: '', SPARKCUE_EVALUATION_LEDGER: '' }
const app = await electron.launch({ executablePath: path.join(root, 'dist/win-unpacked/windows.software.exe'), args: [], cwd: root, env, timeout: 60000 })
const results = [], errors = []
let newCases = 0
try {
  const main = await app.firstWindow(); await main.getByTestId('window-chrome').waitFor()
  assert.equal(await main.evaluate(()=>window.interviewApi.secrets.has('deepseek')), true)
  await main.evaluate(async () => {
    window.qaChunks = {}; window.qaReading = null
    window.interviewApi.llm.onChunk(chunk => {
      const list = window.qaChunks[chunk.requestId]; if(!list) return
      list.push(chunk)
      if(window.qaReading?.generation.revisionId===chunk.requestId) {
        if(chunk.text) window.qaReading.answer += chunk.text
        if(chunk.done) { window.qaReading.generation.phase=chunk.error?'error':'complete'; window.qaReading.speechSupport=chunk.speechSupport }
        void window.interviewApi.transparent.publish(window.qaReading)
      }
    })
    await window.interviewApi.media.setCompactInterview(true)
  })
  const deadline = Date.now()+10000
  while(!app.windows().some(page=>page.url().includes('surface=overlay')) && Date.now()<deadline) await new Promise(r=>setTimeout(r,50))
  const panel=app.windows().find(page=>page.url().includes('surface=overlay'));assert.ok(panel)
  for (const row of cases) {
    const file=path.join(folder,`${row.id}.json`)
    let old; try{old=JSON.parse(await readFile(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
    if(old){results.push(old);continue}
    if(newCases >= Number(process.env.SPARKCUE_0521_MAX_NEW ?? 50)) break
    if(await used()>=50){errors.push('50-call cap reached');break}
    newCases++
    const requestId=`qa0521-${row.id}`, started=Date.now()
    const input={ requestId,providerId:'deepseek',modelSelection:{providerId:'deepseek',modelId:manifest.model},question:row.question,interactionMode:row.interactionMode??'question',groundingLevel:row.level,stage:'final',answerLength:'standard',role:'AI产品经理',transcriptContext:'',evidence:[],candidateContext:{name:'林舟',facts,sourceDocumentIds:['cv']},customInstructions:'',language:'zh',framework:'direct',latencyContext:{origin:'live-answer',questionFinalizedAt:started,contextReadyAt:started} }
    await main.evaluate(async input=>{
      window.qaChunks[input.requestId]=[]
      window.qaReading={sessionId:'qa0521',transcripts:[],records:[],question:input.question,answer:'',outline:'',status:'真实模型验收',error:'',answerLength:input.answerLength,groundingLevel:input.groundingLevel,transcriptionPaused:false,generationPaused:false,generation:{turnId:input.requestId,revisionId:input.requestId,question:input.question,stage:'final',phase:'generating'}}
      await window.interviewApi.transparent.publish(window.qaReading)
      void window.interviewApi.llm.generate(input)
    },input)
    await main.waitForFunction(id=>window.qaChunks[id].some(chunk=>chunk.done),requestId,{timeout:60000})
    await main.waitForTimeout(200)
    const chunks=await main.evaluate(id=>window.qaChunks[id],requestId), done=chunks.find(chunk=>chunk.done)
    const answer=chunks.map(chunk=>chunk.text??'').join('').trim()
    const item={...row,requestId,answer,error:done.error,support:done.speechSupport,trace:done.promptTrace,timings:chunks.filter(chunk=>chunk.runtimeLatency).map(chunk=>chunk.runtimeLatency),elapsedMs:Date.now()-started,callsUsed:await used()}
    await writeFile(file,JSON.stringify(item,null,2),{flag:'wx'});results.push(item)
    if(['intro-3','concept-2','concept-7','chat-3'].includes(row.id)) await panel.screenshot({path:path.join(folder,`${row.id}-real.png`)})
    console.log(JSON.stringify({id:row.id,error:done.error,characters:answer.length,rejected:done.speechSupport?.sourceCheck?.rejected.length,callsUsed:item.callsUsed,elapsedMs:item.elapsedMs}))
    if (!row.unknown && !answer.trim()) { errors.push('Empty expected oral answer; stop before more calls.'); break }
    if (row.kind === 'introduction' && answer.length < 20) { errors.push('Personal speech protocol failure; stop for repair before more calls.'); break }
    if(/余额不足|Insufficient Balance|401|403|402/iu.test(done.error??'')){errors.push(done.error);break}
    assert.equal(sha(await readFile(archive)),baseline)
  }
}catch(e){errors.push(e.stack);process.exitCode=1}
finally{
  await writeFile(path.join(folder,`report-${Date.now()}.json`),JSON.stringify({campaign:manifest.campaign,realModel:true,callsUsed:await used(),completed:results.length===cases.length,results:results.map(({trace,timings,support,...rest})=>rest),errors},null,2))
  await app.close().catch(()=>{})
  console.log(JSON.stringify({completed:results.length,callsUsed:await used(),errors}))
}
