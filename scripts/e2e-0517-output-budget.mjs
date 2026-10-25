import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve(import.meta.dirname,'..'), profile=await mkdtemp(path.join(tmpdir(),'sparkcue-0517-output-'))
const artifacts=process.env.SPARKCUE_E2E_ARTIFACT_DIR||path.join(root,'work','0.5.17','output-budget')
const result={passed:false,checks:[],errors:[]}
let app,page
try{
  await mkdir(artifacts,{recursive:true})
  const bundle=await build({stdin:{contents:"export { createDefaultState } from './src/shared/defaults'; export { createPromptWorkspaceFromState } from './src/shared/promptWorkspace'; export { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from './src/shared/prompts/naturalAnswerPrompts'; export { migratePromptConfiguration } from './src/shared/promptConfiguration'",resolveDir:root},bundle:true,write:false,format:'esm',platform:'node'})
  const helpers=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
  const state=helpers.createDefaultState();state.settings.captureProtection=false;state.settings.asr.mode='demo';state.settings.asr.localAutoStart=false
  const model={providerId:'deepseek',model:'deepseek-flash',temperature:.25,maxOutputTokens:8192}
  const preparation={...model,model:'deepseek-v4-pro'}
  let workspace=helpers.installNaturalAnswerScheme(helpers.createPromptWorkspaceFromState(state),model,preparation)
  workspace.currentSchemeId=helpers.NATURAL_SCHEME_ID;workspace=helpers.migratePromptConfiguration(workspace).workspace
  const historical=JSON.stringify(workspace.configuration.revisions)
  await writeFile(path.join(profile,'interview-state.json'),JSON.stringify(state))
  await writeFile(path.join(profile,'prompt-workspace.json'),JSON.stringify(workspace))
  app=await electron.launch({executablePath:process.env.E2E_EXECUTABLE||createRequire(import.meta.url)('electron'),args:process.env.E2E_EXECUTABLE?[`--user-data-dir=${profile}`]:[root],cwd:root,env:{...process.env,APPDATA:profile,LOCALAPPDATA:profile,INTERVIEW_COPILOT_USER_DATA:profile},timeout:60000})
  page=await app.firstWindow();page.on('pageerror',error=>result.errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav').getByRole('button',{name:'设置',exact:true}).click()
  await page.getByRole('tab',{name:'AI 回答',exact:true}).click()
  const current=()=>page.evaluate(async()=>{const w=await window.interviewApi.prompts.load();return w.configuration.revisions.find(item=>item.id===w.configuration.current[w.currentSchemeId]).snapshot})
  const migrated=await page.evaluate(()=>window.interviewApi.prompts.load())
  assert.equal(JSON.stringify(migrated.configuration.revisions.slice(0,-1)),historical)
  assert.equal(await page.getByLabel('自然口语准备输出上限',{exact:true}).inputValue(),'65536')
  assert.equal((await current()).model.maxOutputTokens,8192)
  result.checks.push('disk-migration-preserves-historical-originals-and-answer-budget')
  const answer=page.getByLabel('回答输出空间上限',{exact:true}), prep=page.getByLabel('自然口语准备输出上限',{exact:true})
  await answer.fill('65536');await prep.fill('131072')
  await page.waitForFunction(async()=>{const w=await window.interviewApi.prompts.load();const s=w.configuration.revisions.find(item=>item.id===w.configuration.current[w.currentSchemeId]).snapshot;return s.model.maxOutputTokens===65536&&s.naturalAnswer.preparationModel.maxOutputTokens===131072})
  for(const value of ['','Infinity','64.5','393217']){
    await answer.fill(value);assert.equal(await answer.getAttribute('aria-invalid'),'true');assert.equal((await current()).model.maxOutputTokens,65536)
  }
  await page.locator('.prompt-flat-nav button').filter({hasText:'上下文与输出'}).click()
  await page.getByRole('button',{name:'后退',exact:true}).click()
  assert.equal(await answer.inputValue(),'393217')
  await answer.fill('393216')
  await page.waitForFunction(async()=>{const w=await window.interviewApi.prompts.load();return w.configuration.revisions.find(item=>item.id===w.configuration.current[w.currentSchemeId]).snapshot.model.maxOutputTokens===393216})
  result.checks.push('high-answer-and-preparation-values-autosave','invalid-input-keeps-last-valid-value','invalid-draft-survives-navigation')
  await page.screenshot({path:path.join(artifacts,'budget-settings.png'),scale:'css'})
  assert(!(await readdir(profile)).some(name=>name.includes('.corrupt-')))
  assert.deepEqual(result.errors,[]);result.passed=true
}catch(error){result.error=error.stack;if(page)await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});throw error}
finally{if(app)await app.close().catch(()=>{});await writeFile(path.join(artifacts,'result.json'),JSON.stringify(result,null,2));await rm(profile,{recursive:true,force:true})}
console.log(JSON.stringify(result,null,2))
