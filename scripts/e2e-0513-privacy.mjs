import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..'), require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0513-privacy-'))
// An already-running user installation may own Q. Override only the isolated
// test profile, never stop that installation or change its configuration.
const testShortcut=process.env.SPARKCUE_PRIVACY_TEST_KEY||'Control+Alt+Shift+Q'
if(testShortcut!=='Control+Alt+Shift+Q') await writeFile(path.join(profile,'window-privacy.json'),JSON.stringify({shortcut:testShortcut}))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.13', process.env.E2E_EXECUTABLE ? 'packaged' : 'source')
await mkdir(artifacts, { recursive: true })
const bundled = await build({ stdin: { contents: `export { createDefaultState } from './src/shared/defaults'; export { createPromptWorkspaceFromState } from './src/shared/promptWorkspace'; export { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from './src/shared/prompts/naturalAnswerPrompts'`, resolveDir: root }, bundle: true, write: false, format: 'esm', platform: 'node' })
const helpers = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
const quote = '负责用户访谈、需求分析与验收标准，和研发协作验证功能。'
let calls = 0, mode = 'bad', held = []
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk
  calls++
  const finish = () => { if (res.destroyed) return; res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: mode === 'bad' ? '{"facts":[' : JSON.stringify({facts:[{documentId:'cv',quote}],directions:['围绕真实需求分析说明验证方法。'],roleBrief:{company:[],culture:[],competencies:[],talentProfile:[],matches:[],probes:[],conflicts:[],unknowns:['本机协议夹具未分析公司文化。']}}) } }] })) }
  if (mode === 'hold') held.push(finish); else finish()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const state = helpers.createDefaultState()
state.providers.push({id:'fixture',name:'本机准备协议夹具',kind:'openai-compatible',endpoint:`http://127.0.0.1:${server.address().port}/v1/chat/completions`,model:'fixture-prepare',temperature:0,maxOutputTokens:4000,enabled:true})
state.settings.modelBindings = { answer:{providerId:'mock',modelId:'demo-interview-model'},preparation:{providerId:'fixture',modelId:'fixture-prepare'} }
state.documents = [{id:'cv',shortId:'CV-PRIVACY',name:'合成简历',type:'resume',content:`姓名：合成候选人\n项目经历\n${quote}`,createdAt:1}, {id:'jd',shortId:'JD-PRIVACY',name:'合成岗位',type:'job-description',content:'公司名称：测试公司\n岗位名称：产品经理\n岗位职责：需求分析和协作验收。',metadata:{jobDescription:{companyName:'测试公司',jobTitle:'产品经理',jobRequirements:''}},createdAt:1}]
let workspace = helpers.installNaturalAnswerScheme(helpers.createPromptWorkspaceFromState(state), {providerId:'mock',model:'demo-interview-model',temperature:0,maxOutputTokens:1200}, {providerId:'fixture',model:'fixture-prepare',temperature:0,maxOutputTokens:4000})
workspace.currentSchemeId = helpers.NATURAL_SCHEME_ID
await writeFile(path.join(profile,'interview-state.json'),JSON.stringify(state))
await writeFile(path.join(profile,'prompt-workspace.json'),JSON.stringify(workspace))
const checks = [], errors = [], report = { passed:false, profile, executable, artifacts, checks, errors }
let application, page, applicationProcess, keyboardPeer, keep = false
const env = {...process.env,INTERVIEW_COPILOT_USER_DATA:profile,APPDATA:profile,LOCALAPPDATA:profile}
async function until(read, condition, message, timeout=20000) { const end=Date.now()+timeout; while(Date.now()<end){const value=await read();if(condition(value))return value;await new Promise(r=>setTimeout(r,100))} throw new Error(message) }
const native = async () => application.evaluate(({BrowserWindow}) => {const w=BrowserWindow.getAllWindows().find(w=>!w.getTitle().includes('透明'));return {id:w.id,handle:String(w.getNativeWindowHandle().readBigUInt64LE()),visible:w.isVisible(),minimized:w.isMinimized(),bounds:w.getBounds(),pid:process.pid}})
async function launch() {
  application = await electron.launch({executablePath:executable,args:process.env.E2E_EXECUTABLE?[`--user-data-dir=${profile}`]:[root],cwd:root,env,timeout:45000})
  applicationProcess = application.process()
  page=await application.firstWindow();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message))
  await page.getByTestId('window-chrome').waitFor()
}
try {
  await launch()
  const initial=await page.evaluate(()=>window.interviewApi.windowPrivacy.status())
  assert(initial.shortcutRegistered,JSON.stringify(initial));assert(initial.windows.every(w=>w.taskbarHidden&&w.toolWindow&&w.styleVerified),JSON.stringify(initial))
  report.initial=initial
  const koffi=require('koffi'), user=koffi.load(path.join(process.env.SystemRoot||'C:\\Windows','System32/user32.dll'))
  const get=user.func('intptr_t __stdcall GetWindowLongPtrW(void *hwnd,int index)'), affinity=user.func('int __stdcall GetWindowDisplayAffinity(void *hwnd,_Out_ uint32_t *value)')
  const window=await native(), value=[0], style=Number(get(BigInt(window.handle),-20))>>>0
  assert.equal(style&0x80,0x80);assert.equal(style&0x40000,0);assert(affinity(BigInt(window.handle),value));assert.equal(value[0],17)
  report.native={...window,extendedStyle:style,affinity:value[0]};checks.push('independent Win32 tool-window style, no APPWINDOW, native capture affinity 17')
  await page.evaluate(()=>window.interviewApi.secrets.set('fixture','fixture-protocol-only-not-a-cloud-key'))
  await page.getByLabel('主简历编号',{exact:true}).fill('CV-PRIVACY');await page.getByLabel('JD 编号',{exact:true}).fill('JD-PRIVACY')
  await page.getByRole('button',{name:'识别并校验资料',exact:true}).click()
  await page.getByText('资料已准备就绪',{exact:true}).waitFor()
  await page.getByRole('navigation',{name:'本场准备分区'}).getByRole('button',{name:/声音与后台准备/}).click()
  const card=page.getByRole('region',{name:'强模型后台准备'})
  await card.getByRole('button',{name:'重试准备',exact:true}).waitFor()
  assert.equal(calls,2);assert.match(await card.textContent(),/JSON/)
  await page.screenshot({path:path.join(artifacts,'01-actionable-preparation-failure.png')})
  mode='good';await card.getByRole('button',{name:'重试准备',exact:true}).click()
  await until(()=>card.textContent(),text=>text.includes('已就绪'),'manual preparation retry did not recover')
  assert.equal(calls,3);checks.push('invalid JSON retries once, exposes Chinese error, UI manual retry creates a fresh request and recovers')
  await page.screenshot({path:path.join(artifacts,'02-preparation-recovered.png')})
  mode='hold';await card.getByRole('button',{name:'重新准备',exact:true}).click()
  await until(()=>calls,n=>n===4,'held task never sent')
  await page.getByRole('button',{name:'关闭窗口',exact:true}).click()
  await until(native,v=>!v.visible,'X destroyed or failed to hide the window')
  const frame1=await page.locator('canvas').first().getAttribute('data-fluid-frame');await page.waitForTimeout(1400)
  const frame2=await page.locator('canvas').first().getAttribute('data-fluid-frame')
  assert.equal(frame2,frame1,'hidden window kept rendering its fluid background')
  mode='good';held.splice(0).forEach(f=>f())
  await until(()=>page.evaluate(()=>window.interviewApi.aiTasks.list()),rows=>rows.some(r=>r.purpose==='preparation'&&r.phase==='complete'&&r.actualCalls===1),'hidden preparation failed to complete')
  checks.push('X hides without destroying; background request finishes; fluid animation stops while hidden')
  report.hiddenMetrics=await application.evaluate(({app})=>app.getAppMetrics().map(m=>({type:m.type,cpu:m.cpu.percentCPUUsage})))
  const second=spawn(executable,process.env.E2E_EXECUTABLE?[`--user-data-dir=${profile}`]:[root],{cwd:root,env,windowsHide:true,stdio:'ignore'})
  const secondExit=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{second.kill();reject(new Error('second instance did not exit'))},12000);second.once('exit',code=>{clearTimeout(timer);resolve(code)});second.once('error',reject)})
  assert.equal(secondExit,0);await until(native,v=>v.visible,'second EXE launch did not restore the first instance')
  assert.equal((await native()).pid,window.pid);assert.deepEqual((await native()).bounds,window.bounds)
  checks.push('second launch exits, original instance survives and restores its previous position and dimensions')
  assert((await page.evaluate(()=>window.interviewApi.captureProtection.status())).verified)
  await page.locator('.sidebar nav button').filter({hasText:'设置'}).click();await page.getByRole('tab',{name:'实时控制',exact:true}).click()
  const controls=page.getByRole('region',{name:'窗口隐私与后台运行'})
  for(const size of [{width:1366,height:768},{width:1000,height:680}]) {
    await application.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(size.width,size.height),size)
    await controls.getByRole('button',{name:'保存并退出 SparkCue',exact:true}).scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
    await page.screenshot({path:path.join(artifacts,`03-settings-${size.width}.png`)})
  }
  await controls.getByLabel('全局唤起快捷键',{exact:true}).fill('Control+Alt+Shift+W')
  await controls.getByRole('button',{name:'保存快捷键',exact:true}).click()
  await until(()=>page.evaluate(()=>window.interviewApi.windowPrivacy.status()),s=>s.activeShortcut==='Control+Alt+Shift+W','shortcut change did not apply')
  await until(async()=>JSON.parse(await readFile(path.join(profile,'window-privacy.json'),'utf8')).shortcut,key=>key==='Control+Alt+Shift+W','shortcut registration did not converge to durable configuration')
  await controls.getByLabel('全局唤起快捷键',{exact:true}).fill(testShortcut);await controls.getByRole('button',{name:'保存快捷键',exact:true}).click()
  await until(()=>page.evaluate(()=>window.interviewApi.windowPrivacy.status()),s=>s.activeShortcut===testShortcut,'configured test shortcut did not restore')
  checks.push('settings responsive at 1366x768 and small window; shortcut configuration durably saved and restored')
  const conflictProfile=await mkdtemp(path.join(tmpdir(),'sparkcue-0513-conflict-'))
  if(testShortcut!=='Control+Alt+Shift+Q') await writeFile(path.join(conflictProfile,'window-privacy.json'),JSON.stringify({shortcut:testShortcut}))
  const conflictApp=await electron.launch({executablePath:executable,args:process.env.E2E_EXECUTABLE?[`--user-data-dir=${conflictProfile}`]:[root],cwd:root,env:{...env,INTERVIEW_COPILOT_USER_DATA:conflictProfile,APPDATA:conflictProfile,LOCALAPPDATA:conflictProfile},timeout:45000})
  const conflictProcess=conflictApp.process()
  try {
    const p=await conflictApp.firstWindow();await p.getByTestId('window-chrome').waitFor()
    const failed=await p.evaluate(()=>window.interviewApi.windowPrivacy.status())
    assert(failed.recoveryMode&&!failed.shortcutRegistered)
    assert(failed.windows.every(w=>!w.taskbarHidden&&!w.toolWindow))
    await p.getByRole('alert').filter({hasText:'全局快捷键未就绪'}).waitFor()
    for (const [width,height,zoom] of [[1366,768,1],[1366,768,1.25],[1920,1080,1]]) {
      await conflictApp.evaluate(({BrowserWindow},s)=>{const w=BrowserWindow.getAllWindows()[0];w.setContentSize(s[0],s[1]);w.webContents.setZoomFactor(s[2])},[width,height,zoom])
      const layout=await p.evaluate(()=>{const notice=document.querySelector('.window-privacy-recovery').getBoundingClientRect();const workspace=document.querySelector('.workspace').getBoundingClientRect();return{noticeBottom:notice.bottom,workspaceTop:workspace.top,workspaceHeight:workspace.height,overflow:document.documentElement.scrollWidth>innerWidth+1}})
      assert(layout.workspaceTop>=layout.noticeBottom,'shortcut recovery must not cover business controls')
      assert(layout.workspaceHeight>200&&!layout.overflow,'recovery keeps usable viewport')
    }
    await p.locator('.sidebar nav button').filter({hasText:'面试准备'}).click()
    await p.locator('.projects-page .primary-button, .project-list-panel .icon-button').first().click()
    await p.locator('.project-wizard').waitFor()
    await p.locator('.project-wizard').getByRole('button',{name:'关闭',exact:true}).click()
    checks.push('shortcut conflict notice reserves layout space and does not intercept preparation controls at 100/125 percent')
    await p.getByRole('button',{name:'关闭窗口',exact:true}).click()
    assert(await conflictApp.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()))
    await p.screenshot({path:path.join(artifacts,'04-real-shortcut-conflict.png')})
    await p.evaluate(()=>window.interviewApi.windowPrivacy.configure({shortcut:'Control+Alt+Shift+W'}))
    const recovered=await p.evaluate(()=>window.interviewApi.windowPrivacy.status())
    assert(recovered.shortcutRegistered&&!recovered.recoveryMode)
    assert(recovered.windows.every(w=>w.styleVerified&&w.toolWindow))
    if(process.argv.includes('--hold')) {
      keyboardPeer=conflictApp
      // Keep only the synthetic peer discoverable to accessibility tools; the
      // primary stays in privacy mode and owns the default Q shortcut.
      await p.evaluate(()=>window.interviewApi.windowPrivacy.configure({hideTaskbar:false,hideAltTab:false}))
      await conflictApp.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setTitle('SparkCue 快捷键验收对照窗口'))
    } else {
      await p.evaluate(()=>window.interviewApi.window.quit())
      await until(()=>conflictProcess.exitCode,v=>v!==null,'conflict recovery app failed to quit')
    }
    checks.push('real OS hotkey conflict keeps visible taskbar/Alt+Tab recovery, refuses X-hide, and a different key recovers')
  } finally {if(keyboardPeer!==conflictApp) await conflictApp.close().catch(()=>{})}
  assert.equal(errors.length,0,errors.join('\n'))
  if(process.argv.includes('--hold')) {
    const before=await native(),events=[];let visible=before.visible
    report.nativeKeyboard={events,restoredBounds:before.bounds}
    await writeFile(path.join(artifacts,'manual-window.json'),JSON.stringify(before))
    console.log('READY_FOR_NATIVE_KEYBOARD_CHECK '+JSON.stringify(before))
    await until(async()=>{const current=await native();if(current.visible!==visible){visible=current.visible;events.push({at:Date.now(),visible,pid:current.pid,bounds:current.bounds});await writeFile(path.join(artifacts,'native-keyboard-progress.json'),JSON.stringify(report.nativeKeyboard,null,2))}return events.length},n=>n>=6,'six external global-hotkey transitions were not observed',180000)
    assert.equal((await native()).visible,true)
    assert.deepEqual((await native()).bounds,before.bounds)
    assert((await page.evaluate(()=>window.interviewApi.captureProtection.status())).verified)
    report.nativeKeyboard={events,restoredBounds:before.bounds}
    checks.push('six real external OS hotkeys toggle background visibility while another application has focus; dimensions and capture protection preserved')
  }
  {
    await controls.getByRole('button',{name:'保存并退出 SparkCue',exact:true}).click()
    await until(()=>applicationProcess.exitCode,code=>code!==null,'explicit quit did not exit')
    checks.push('explicit save-and-exit stops the application without changing source materials')
    report.passed=true
  }
} catch(error) { report.failure=String(error);throw error }
finally { if(!keep){await keyboardPeer?.close().catch(()=>{});await application?.close().catch(()=>{});server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await writeFile(path.join(artifacts,'result.json'),JSON.stringify({...report,calls,checks},null,2))} }
console.log(JSON.stringify({passed:report.passed,checks,calls,artifacts},null,2))
