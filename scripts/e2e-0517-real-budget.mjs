import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve(import.meta.dirname,'..'), artifacts=path.join(root,'work','0.5.17','real-budget')
const source=path.join(process.env.APPDATA,'interview-copilot-mvp'), profile=await mkdtemp(path.join(tmpdir(),'sparkcue-0517-real-'))
const ledger=path.join(artifacts,'calls.jsonl'), hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const report={passed:false,limit:3,checks:[],sourceHashes:{},sourceUnchanged:false}
let app,page
try{
  await mkdir(artifacts,{recursive:true})
  try{await writeFile(ledger,JSON.stringify({type:'campaign',campaign:'sparkcue-0.5.17-output',limit:3,at:Date.now()})+'\n',{flag:'wx'})}catch(error){if(error.code!=='EEXIST')throw error}
  const existing=(await readFile(ledger,'utf8')).trim().split('\n').map(JSON.parse)
  assert(existing[0].campaign==='sparkcue-0.5.17-output'&&existing[0].limit===3)
  assert(existing.filter(event=>event.type==='reserved').length<3,'三次额度已用完；禁止重置账本')
  const sourceState=JSON.parse(await readFile(path.join(source,'interview-state.json'),'utf8'))
  for(const file of ['interview-state.json','prompt-workspace.json','provider-secrets.json','Local State'])report.sourceHashes[file]=hash(await readFile(path.join(source,file)))
  for(const file of ['provider-secrets.json','Local State'])await copyFile(path.join(source,file),path.join(profile,file))
  const resume=process.argv.includes('--fixture-data')?{id:'budget-fixture-resume',name:'项目合成验收简历',type:'resume',content:await readFile(path.join(root,'docs/p0/fixtures/resume.md'),'utf8'),createdAt:Date.now()}:sourceState.documents.find(doc=>doc.type==='resume'&&doc.content?.length>100)
  const jd=sourceState.documents.find(doc=>doc.type==='job-description'&&doc.content?.length>100&&doc.metadata?.jobDescription?.companyName)??{id:'budget-fixture-jd',name:'项目 JD 验收资料',type:'job-description',content:await readFile(path.join(root,'docs/p0/fixtures/job-description.md'),'utf8'),createdAt:Date.now(),metadata:{jobDescription:{companyName:'星云智研',jobTitle:'AI 产品经理',source:'user-edited'}}}
  assert(resume,'当前资料中需要一份可读简历')
  report.dataSource=process.argv.includes('--fixture-data')?'repository-synthetic-resume-and-jd':jd.id==='budget-fixture-jd'?'current-resume-and-repository-jd':'current-resume-and-jd'
  report.configuration='isolated natural scheme, legacy 8192 preparation budget'
  const docs=[resume,jd]
  const state={...sourceState,documents:docs,sessions:[],projects:[],providers:sourceState.providers.map(provider=>provider.id==='deepseek'?{...provider,enabled:true}:provider),settings:{...sourceState.settings,activeProviderId:'deepseek',modelBindings:{answer:{providerId:'deepseek',modelId:'deepseek-flash'},preparation:{providerId:'deepseek',modelId:'deepseek-v4-pro'}},captureProtection:false,asr:{...sourceState.settings.asr,mode:'demo',localAutoStart:false}}}
  const bundle=await build({stdin:{contents:"export { createPromptWorkspaceFromState } from './src/shared/promptWorkspace'; export { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from './src/shared/prompts/naturalAnswerPrompts'; export { migratePromptConfiguration } from './src/shared/promptConfiguration'",resolveDir:root},bundle:true,write:false,format:'esm',platform:'node'})
  const helpers=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
  const model={providerId:'deepseek',model:'deepseek-flash',temperature:.25,maxOutputTokens:8192}
  const controlled=helpers.installNaturalAnswerScheme(helpers.createPromptWorkspaceFromState(state),model,{...model,model:'deepseek-v4-pro'})
  controlled.currentSchemeId=helpers.NATURAL_SCHEME_ID
  await writeFile(path.join(profile,'prompt-workspace.json'),JSON.stringify(helpers.migratePromptConfiguration(controlled).workspace))
  await writeFile(path.join(profile,'interview-state.json'),JSON.stringify(state))
  app=await electron.launch({executablePath:process.env.E2E_EXECUTABLE||createRequire(import.meta.url)('electron'),args:process.env.E2E_EXECUTABLE?[`--user-data-dir=${profile}`]:[root],cwd:root,env:{...process.env,APPDATA:profile,LOCALAPPDATA:profile,INTERVIEW_COPILOT_USER_DATA:profile,SPARKCUE_EVALUATION_LEDGER:''},timeout:60000})
  // The actual transport boundary reserves and fsyncs a slot before every cloud
  // request. Failures, format retries and auxiliary requests consume the same cap.
  await app.evaluate(async(_electron,file)=>{
    const fs=process.getBuiltinModule('fs'), original=globalThis.fetch
    const append=event=>{const fd=fs.openSync(file,'a');try{fs.writeSync(fd,JSON.stringify(event)+'\n');fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
    globalThis.fetch=async(input,init)=>{
      const url=new URL(typeof input==='string'?input:input.url)
      if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return original(input,init)
      if(url.hostname!=='api.deepseek.com')throw new Error('本轮验收仅允许 DeepSeek 官方接口')
      const events=fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)
      const used=events.filter(event=>event.type==='reserved').length
      if(used>=3)throw new Error('本轮真实请求已达到 3 次上限，已阻止发送')
      let body={};try{body=JSON.parse(String(init?.body??'{}'))}catch{}
      const ordinal=used+1
      append({type:'reserved',ordinal,at:Date.now(),model:body.model,maxTokens:body.max_tokens??body.max_completion_tokens,thinking:body.thinking?.type,stream:body.stream})
      try{
        const response=await original(input,init)
        append({type:'response',ordinal,at:Date.now(),status:response.status})
        if(!body.stream)fs.writeFileSync(file.replace(/calls\.jsonl$/,`response-${ordinal}.json`),await response.clone().text())
        return response
      }catch(error){append({type:'network-error',ordinal,at:Date.now(),name:error.name});throw error}
    }
  },ledger)
  page=await app.firstWindow();await page.getByTestId('window-chrome').waitFor()
  assert(await page.evaluate(()=>window.interviewApi.secrets.has('deepseek')),'隔离副本无法解密已有密钥；未发送真实请求')
  const workspace=await page.evaluate(()=>window.interviewApi.prompts.load())
  const current=workspace.configuration.revisions.find(item=>item.id===workspace.configuration.current[workspace.currentSchemeId])
  assert(current?.snapshot.naturalAnswer,'当前方案未启用后台准备')
  assert.equal(current.snapshot.model.providerId,'deepseek')
  assert(current.snapshot.naturalAnswer.preparationModel.maxOutputTokens>=65536,'当前准备配置未升级到至少 64K')
  const snapshot=structuredClone(current.snapshot);snapshot.model.maxOutputTokens=65536
  const configured=await page.evaluate(input=>window.interviewApi.prompts.configure(input),{schemeId:workspace.currentSchemeId,baseRevision:current.id,snapshot,notes:'隔离验收：回答 64K 设置，只测试实际篇幅约束'})
  const schemeId=configured.workspace.currentSchemeId, versionId=configured.workspace.configuration.current[schemeId]
  const role=jd.metadata.jobDescription.jobTitle||'AI 产品经理'
  report.models={answer:snapshot.model.model,preparation:snapshot.naturalAnswer.preparationModel.model}
  console.log('Starting bounded real preparation at',snapshot.naturalAnswer.preparationModel.maxOutputTokens,'tokens')
  const preparation=await page.evaluate(input=>window.interviewApi.naturalPreparation.start(input),{requestId:`budget-preparation-${Date.now()}`,schemeId,versionId,documentIds:docs.map(doc=>doc.id),role,force:true})
  report.preparation={phase:preparation.phase,message:preparation.message,failure:preparation.failure,model:preparation.plan?.model,tokenUsage:preparation.plan?.tokenUsage,finishReason:preparation.plan?.finishReason,facts:preparation.plan?.facts.length,directions:preparation.plan?.directions.length}
  assert.equal(preparation.phase,'ready',preparation.message)
  assert.equal(preparation.plan.providerRequest.body.max_tokens,snapshot.naturalAnswer.preparationModel.maxOutputTokens)
  report.checks.push('real-preparation-uses-raised-budget-and-passes-source-validation')
  const remaining=3-(await readFile(ledger,'utf8')).trim().split('\n').map(JSON.parse).filter(event=>event.type==='reserved').length
  if(remaining>0){
  console.log('Preparation ready; testing bounded real answer')
  const request={requestId:`budget-answer-${Date.now()}`,providerId:'deepseek',question:'请简短说明你在资料中最近一段经历的主要职责。',role,stage:'final',interactionMode:'question',answerLength:'one-line',groundingLevel:5,language:'zh',framework:'direct',transcriptContext:'',customInstructions:'',evidence:[{documentId:resume.id,documentName:resume.name,documentType:'resume',quote:resume.content.slice(0,1200),score:1}],candidateContext:{sourceDocumentIds:[resume.id],facts:resume.content.split('\n').map(text=>text.trim()).filter(Boolean).slice(0,8)},promptScheme:{schemeId,versionId,configurationRevision:versionId},preparationRef:{id:preparation.plan.id,documentIds:docs.map(doc=>doc.id)}}
  const answer=await page.evaluate(input=>new Promise(resolve=>{
    let text='',timer;const off=window.interviewApi.llm.onChunk(chunk=>{if(chunk.requestId!==input.requestId)return;if(chunk.text)text+=chunk.text;if(chunk.done){clearTimeout(timer);off();resolve({characters:text.length,error:chunk.error,trace:chunk.promptTrace})}})
    timer=setTimeout(()=>{off();void window.interviewApi.llm.cancel(input.requestId);resolve({error:'answer-timeout'})},90000)
    void window.interviewApi.llm.promptTest({request:input,source:'published'}).catch(error=>{clearTimeout(timer);off();resolve({error:String(error)})})
  }),request)
  report.answer={characters:answer.characters,error:answer.error,tokenUsage:answer.trace?.tokenUsage,maxTokens:answer.trace?.providerRequest?.body?.max_tokens,preparationVersionMatched:answer.trace?.preparationVersionId===preparation.plan.id}
  assert(!answer.error,answer.error)
  assert(answer.characters>0)
  assert(report.answer.maxTokens<=534,'一句直答被高额度扩成了长文预算')
  report.checks.push('real-answer-preserves-short-mode-with-high-configured-budget')
  }else report.answer={notRun:'three-call-limit; covered by local request and UI tests'}
  report.passed=true
}catch(error){report.error=error.stack;throw error}
finally{
  if(app)await app.close().catch(()=>{})
  const events=(await readFile(ledger,'utf8')).trim().split('\n').map(JSON.parse)
  report.actualCloudRequests=events.filter(event=>event.type==='reserved').length
  report.sourceUnchanged=(await Promise.all(Object.entries(report.sourceHashes).map(async([file,expected])=>hash(await readFile(path.join(source,file)))===expected))).every(Boolean)
  await writeFile(path.join(artifacts,`result-${Date.now()}.json`),JSON.stringify(report,null,2));await writeFile(path.join(artifacts,'result.json'),JSON.stringify(report,null,2))
  await rm(profile,{recursive:true,force:true})
}
console.log(JSON.stringify(report,null,2))
