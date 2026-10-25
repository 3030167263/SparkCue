import { chromium } from 'playwright-core'
import { createRequire } from 'node:module'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:net'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve(import.meta.dirname,'..'), require=createRequire(import.meta.url)
const {verifyResourceManifest}=require('./resource-manifest.cjs')
const identity=JSON.parse(await readFile(path.join(root,'build/windows-identity.json'),'utf8'))
const executable=path.resolve(process.env.PORTABLE_EXECUTABLE||path.join(root,'dist',identity.originalFilename))
const expected=path.join(root,'dist','win-unpacked','resources')
const profile=await mkdtemp(path.join(tmpdir(),'sparkcue-0517-portable-'))
const artifacts=process.env.SPARKCUE_E2E_ARTIFACT_DIR||path.join(root,'work','0.5.17','portable')
const report={passed:false,executable,isolatedProfile:true,checks:[],launches:[]}
const wrappers=[]
let browser,page
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function bounded(task,ms,message){let timer;try{return await Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),ms)})])}finally{clearTimeout(timer)}}
const exec=promisify(execFile)
const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve))
async function processes(){
  const quote=value=>value.replaceAll("'","''")
  const {stdout}=await exec('pwsh',['-NoProfile','-Command',`Get-CimInstance Win32_Process -Filter "Name = '${quote(identity.originalFilename)}'" | Where-Object { $_.CommandLine -like '*${quote(profile)}*' } | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`],{windowsHide:true})
  if(!stdout.trim())return[];const value=JSON.parse(stdout);return Array.isArray(value)?value:[value]
}
function launch(){
  const child=spawn(executable,[`--user-data-dir=${profile}`,`--remote-debugging-port=${port}`,'--remote-debugging-address=127.0.0.1'],{cwd:root,windowsHide:true,env:{...process.env,APPDATA:profile,LOCALAPPDATA:profile,INTERVIEW_COPILOT_USER_DATA:profile},stdio:'ignore'})
  const closed=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject)})
  wrappers.push(child);return{child,closed}
}
async function open(){
  const run=launch(),deadline=Date.now()+150000
  let version
  while(Date.now()<deadline){try{version=await(await fetch(`http://127.0.0.1:${port}/json/version`)).json();break}catch{await pause(500)}}
  assert(version?.webSocketDebuggerUrl,'便携包未创建可检查的 Electron 页面')
  browser=await chromium.connectOverCDP(version.webSocketDebuggerUrl)
  page=browser.contexts()[0].pages().find(item=>!item.url().includes('surface=overlay'))||await browser.contexts()[0].waitForEvent('page')
  await page.getByTestId('window-chrome').waitFor({timeout:30000})
  await page.evaluate(async()=>{const status=await window.interviewApi.windowPrivacy.status();if(status.settings.closeToBackground)await window.interviewApi.windowPrivacy.configure({closeToBackground:false,shortcut:'Control+Alt+Shift+F22'})})
  const owned=await processes()
  const main=owned.find(item=>item.ExecutablePath!==executable&&!item.CommandLine.includes('--type='))
  assert(main,'未找到独立解包的主进程')
  const resources=path.join(path.dirname(main.ExecutablePath),'resources')
  const manifest=await verifyResourceManifest(resources,expected)
  report.launches.push({processId:main.ProcessId,executablePath:main.ExecutablePath,resources,fileCount:manifest.files.length})
  return{...run,resources,main}
}
async function close(run){
  await page.evaluate(()=>window.interviewApi.window.close())
  await bounded(run.closed,30000,'便携包未正常退出')
  await browser.close().catch(()=>{});browser=undefined
  await pause(500)
}
try{
  await mkdir(artifacts,{recursive:true})
  await writeFile(path.join(profile,'interview-state.json'),JSON.stringify({documents:[],sessions:[],settings:{captureProtection:false,windowPrivacy:{hideTaskbar:false,hideAltTab:false,closeToBackground:false},asr:{mode:'demo',localAutoStart:false}}}))
  await verifyResourceManifest(expected)
  const first=await open()
  assert.equal(await page.getByTestId('fluid-ink-backdrop').count(),0)
  const instance=await page.evaluate(()=>window.__portableAcceptanceId=crypto.randomUUID())
  for(let i=0;i<2;i++){
    const repeated=launch()
    await bounded(repeated.closed,150000,'重复启动器未退出')
    process.kill(first.main.ProcessId,0)
    await verifyResourceManifest(first.resources,expected)
    assert.equal(await page.evaluate(()=>window.__portableAcceptanceId),instance)
    report.checks.push(`repeat-${i+1}-preserves-full-running-resources`)
  }
  report.startedPage={title:await page.title(),brand:await page.locator('.brand').innerText(),privacy:await page.evaluate(()=>window.interviewApi.windowPrivacy.status())}
  assert.equal(report.startedPage.title,'SparkCue · 为面试来点灵感')
  report.visualAcceptance='Full visible UI is accepted on win-unpacked; portable checks startup, process identity, resources and lifecycle.'
  await close(first)
  const second=await open()
  assert.notEqual(second.resources,first.resources,'两次冷启动复用了同一个临时目录')
  await verifyResourceManifest(second.resources,expected)
  report.checks.push('unique-directory-per-cold-launch','full-manifest-identical','electron-ui-started')
  await close(second)
  assert.equal((await processes()).length,0)
  report.checks.push('normal-quit-no-owned-processes')
  report.passed=true
}catch(error){report.error=error.stack;if(page)await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});throw error}
finally{
  if(browser)await browser.close().catch(()=>{})
  for(const owned of await processes().catch(()=>[])){try{process.kill(owned.ProcessId,'SIGKILL')}catch{}}
  for(const child of wrappers){try{process.kill(child.pid,'SIGKILL')}catch{}}
  await writeFile(path.join(artifacts,'result.json'),JSON.stringify(report,null,2))
  if(path.dirname(profile)===path.resolve(tmpdir())&&path.basename(profile).startsWith('sparkcue-0517-portable-'))await rm(profile,{recursive:true,force:true}).catch(()=>{})
}
console.log(JSON.stringify(report,null,2))
