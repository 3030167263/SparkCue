import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.21/panel-opaque')
await mkdir(artifacts, { recursive: true })
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-opaque-'))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { asr: { mode: 'mock', localAutoStart: false } }, sessions: [], documents: [] }))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
const report = { passed: false, paidCalls: 0, checks: [], errors: [], profile }
let app
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  const main = await app.firstWindow()
  await main.getByTestId('window-chrome').waitFor()
  await main.evaluate(async () => {
    window.panelCommands = []
    window.interviewApi.transparent.onCommand(command => window.panelCommands.push(command))
    await window.interviewApi.reading.configure({ scope: 'panel', distance: 50, duration: 300, backgroundColor: '#18212b', textColor: '#edf4ff', shortcuts: { rewrite: 'Alt+R', 'next-version': 'Alt+N', restore: 'Alt+B', next: 'Alt+Down' } })
    await window.interviewApi.transparent.publish({ sessionId: 'opaque-fixture', records: [], transcripts: [{ id: 'q', speaker: 'interviewer', text: '请介绍你负责的工作。', kind: 'final' }, { id: 'a', speaker: 'candidate', text: '我负责整理需求和核对验收记录。', kind: 'final' }], question: '请介绍你负责的工作。', answer: '我会先确认目标，再说明我负责的具体工作。', outline: '', status: '本机界面验证', error: '', answerLength: 'standard', groundingLevel: 5, transcriptionPaused: false, generationPaused: false, generation: { turnId: 'turn1', revisionId: 'answer1', question: '请介绍你负责的工作。', stage: 'final', phase: 'complete' } })
    await window.interviewApi.media.setCompactInterview(true)
  })
  let panel
  for (let i=0;i<100;i++) { panel=app.windows().find(page=>page.url().includes('surface=overlay')); if(panel)break; await new Promise(resolve=>setTimeout(resolve,50)) }
  assert.ok(panel)
  panel.on('pageerror', e => report.errors.push(e.message))
  await panel.locator('[data-reading-version="answer1"]').waitFor()
  assert.equal(await panel.locator('.transparent-columns > section').count(), 3)
  assert.equal(await panel.locator('button').count(), 0)
  assert.equal(await panel.locator('select').count(), 1)
  assert.equal(await panel.locator('.transparent-interview').evaluate(el=>getComputedStyle(el).backgroundColor), 'rgb(24, 33, 43)')
  assert.equal(await panel.locator('.transparent-column.ai').evaluate(el=>getComputedStyle(el).color), 'rgb(237, 244, 255)')
  await panel.getByLabel('极简面板回答档位').selectOption('8')
  await panel.locator('.reader-feed').focus()
  await panel.keyboard.press('Alt+r')
  await main.waitForFunction(()=>window.panelCommands.some(c=>c.action==='rewrite'))
  assert.ok(await main.evaluate(()=>window.panelCommands.some(c=>c.action==='level' && c.value===8)))
  report.checks.push('three columns, only grounding selector, opaque palette, local shortcut routes, grounding command')
  for (const size of [{width:1080,height:640},{width:720,height:450}]) {
    await app.evaluate(({ BrowserWindow }, size)=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('surface=overlay')).setSize(size.width,size.height),size)
    await panel.waitForTimeout(150)
    assert.ok(await panel.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await panel.screenshot({path:path.join(artifacts,`panel-${size.width}.png`)})
  }
  await main.evaluate(()=>window.interviewApi.reading.configure({ scope: 'panel', distance:50,duration:300,backgroundColor:'#fff6e6',textColor:'#302818',shortcuts:{restore:'Alt+B'} }))
  await panel.waitForFunction(()=>getComputedStyle(document.querySelector('.transparent-interview')).backgroundColor==='rgb(255, 246, 230)')
  await panel.screenshot({path:path.join(artifacts,'panel-custom-light.png')})
  const stored=JSON.parse(await readFile(path.join(profile,'reading-settings.json'),'utf8'))
  assert.equal(stored.backgroundColor,'#fff6e6')
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+b')
  await main.waitForFunction(()=>window.panelCommands.some(c=>c.action==='restore'))
  report.checks.push('two sizes without overflow, palette hot update and persisted settings, restore shortcut')
  assert.deepEqual(report.errors,[]); report.passed=true
} catch(error) { report.errors.push(String(error.stack||error)); process.exitCode=1 }
finally { await writeFile(path.join(artifacts,'report.json'),JSON.stringify(report,null,2)); await app?.close(); console.log(JSON.stringify(report)) }
