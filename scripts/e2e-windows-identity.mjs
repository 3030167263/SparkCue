import { _electron as electron } from 'playwright-core'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const root=path.resolve(import.meta.dirname,'..')
const identity=JSON.parse(await readFile(path.join(root,'build/windows-identity.json'),'utf8'))
const executable=path.join(root,'dist/win-unpacked',identity.originalFilename)
const artifacts=process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root,'work/0.5.13/name-fix')
await mkdir(artifacts,{recursive:true})
const profile=await mkdtemp(path.join(tmpdir(),'sparkcue-identity-'))
await writeFile(path.join(profile,'interview-state.json'),JSON.stringify({settings:{asr:{mode:'demo',localAutoStart:false}}}))
const app=await electron.launch({executablePath:executable,args:[`--user-data-dir=${profile}`],cwd:root,env:{...process.env,APPDATA:profile,LOCALAPPDATA:profile,INTERVIEW_COPILOT_USER_DATA:profile},timeout:45000})
const processHandle=app.process(), report={passed:false,executable,profile}
try {
  const page=await app.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  const info=await app.evaluate(({app,BrowserWindow})=>({name:app.getName(),userData:app.getPath('userData'),pid:process.pid,exe:app.getPath('exe'),title:BrowserWindow.getAllWindows()[0].getTitle()}))
  assert.equal(info.name,identity.fileDescription)
  assert.equal(path.basename(info.exe),identity.originalFilename)
  assert.equal(info.userData,profile)
  assert.match(await page.getByTestId('window-chrome').textContent(),/SparkCue/)
  assert.match(info.title,/SparkCue/)
  const logo=page.locator('.brand img').first()
  assert(await logo.count()||await page.locator('img[src*="sparkcue-logo"]').count())
  await page.locator('.sidebar nav button').filter({hasText:'设置'}).click()
  await page.getByRole('tab',{name:'实时控制',exact:true}).click()
  await page.getByRole('region',{name:'窗口隐私与后台运行'}).waitFor()
  await page.screenshot({path:path.join(artifacts,'internal-brand-kept.png')})
  Object.assign(report,{runtime:info,asarSha256:createHash('sha256').update(await readFile(path.join(root,'dist/win-unpacked/resources/app.asar'))).digest('hex')})
  if(process.argv.includes('--hold')) {
    const release=path.join(artifacts,`release-${info.pid}.txt`)
    console.log('READY_FOR_TASK_MANAGER '+JSON.stringify({...info,release}))
    const deadline=Date.now()+180000
    while(Date.now()<deadline) { if(await stat(release).then(()=>true,()=>false)) break; await new Promise(resolve=>setTimeout(resolve,250)) }
    assert(await stat(release).then(()=>true,()=>false),'Task Manager observation was not confirmed')
  }
  await page.evaluate(()=>window.interviewApi.window.quit())
  const deadline=Date.now()+12000
  while(processHandle.exitCode===null&&Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,100))
  assert.notEqual(processHandle.exitCode,null)
  report.passed=true
} finally {
  await app.close().catch(()=>{})
  await writeFile(path.join(artifacts,'runtime-identity.json'),JSON.stringify(report,null,2))
}
console.log(JSON.stringify(report,null,2))
