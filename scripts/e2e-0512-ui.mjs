import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rename, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import http from 'node:http'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0512-ui-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.12/ui')
await mkdir(artifacts, { recursive: true })
let transportMode = 'hold'
const transports = [], heldResponses = []
const respond = (res) => { if (!res.destroyed) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: '协议准备成功：核对案例方法与岗位关联。', directions: ['核对问题与验证方法'], uncertainties: ['他人案例不是本人经历'], quote: '仅参考解决问题的方法', kind: 'third-party-example' }) } }] })) } }
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk
  transports.push(JSON.parse(raw))
  if (transportMode === 'hold') heldResponses.push(res); else respond(res)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const stateFile = path.join(profile, 'interview-state.json'), heldFile = `${stateFile}.probe-held`
await writeFile(path.join(profile,'window-privacy.json'),JSON.stringify({shortcut:'Control+Alt+Shift+F23'}))
await writeFile(stateFile, JSON.stringify({ providers: [{ id: 'custom', name: '本机材料协议夹具', kind: 'openai-compatible', endpoint: `http://127.0.0.1:${server.address().port}/v1/chat/completions`, model: 'fixture-material', enabled: true, temperature: 0, maxOutputTokens: 1800 }], documents: [
  { id: 'cv', shortId: 'CV-UI', name: '合成候选人简历', type: 'resume', content: '姓名：合成候选人\n项目经历\n负责用户访谈、需求分析、功能验收，与研发协作验证产品。\n教育经历\n测试大学，本科。', createdAt: 1 },
  { id: 'jd', shortId: 'JD-UI', name: '合成产品岗位', type: 'job-description', content: '公司名称：合成科技\n岗位名称：产品经理\n岗位职责：负责用户访谈、需求分析、验证与协作。', metadata: { jobDescription: { companyName: '合成科技', jobTitle: '产品经理', jobRequirements: '' } }, createdAt: 1 },
  { id: 'mat', name: '他人案例与准备方向', type: 'other', content: '他人案例，仅参考解决问题的方法，不是候选人的经历。'.repeat(240), createdAt: 1 }
], sessions: [], importFeedback: [] }))
let app, page, held = false
const checks = [], errors = [], geometry = [], motion = []
async function until(read, test, message) { const deadline = Date.now() + 20000; while (Date.now() < deadline) { const result = await read(); if (test(result)) return result; await new Promise((resolve) => setTimeout(resolve, 100)) } throw new Error(message) }
async function shot(name) { await page.screenshot({ path: path.join(artifacts, `${name}.png`), scale: 'css' }) }
async function nav(name) { await page.locator('.sidebar nav button').filter({ hasText: name }).click() }
async function inspect(name) {
  // Stable layout evidence; instantaneous navigation frames are tested separately.
  await page.waitForTimeout(350)
  const result = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth + 1,
    workspaceScrollable: document.querySelector('.workspace').scrollHeight > document.querySelector('.workspace').clientHeight + 1 }))
  assert.equal(result.overflow, false, `${name}: horizontal overflow`)
  assert.equal(result.workspaceScrollable, false, `${name}: global scroll must not conceal page controls`)
  geometry.push({ name, ...result }); await shot(name)
}
async function inspectMotion(name, selector, text) {
  const frames = await page.evaluate(async ({ selector, text }) => {
    const target = [...document.querySelectorAll(selector)].find((element) => element.textContent.trim() === text || element.textContent.includes(text))
    if (!target) throw new Error(`Missing navigation control: ${text}`)
    target.click()
    const samples = [], boundaries = '.view-frame,.page,.page-header,.settings-section,.user-profile-panel,.document-card,.history-detail-content,.history-list-panel,.prompt-preview-workspace,.prompt-test-workspace,.interview-binding-setup'
    for(let i=0;i<12;i++) {
      await new Promise(requestAnimationFrame)
      const frame = document.querySelector('.view-frame:not(.is-parked)')
      const rect = frame.getBoundingClientRect()
      // Card hover CSSTransitions are intentional micro-feedback, not page
      // entrance CSSAnimations. Root geometry is independently checked below.
      samples.push({ width: rect.width, height: rect.height, top: rect.top, animations: document.getAnimations().filter((a) => a instanceof CSSAnimation && a.playState === 'running' && a.effect?.target instanceof Element && a.effect.target.matches(boundaries)).map((a) => a.animationName) })
    }
    return samples
  }, {selector,text})
  assert.equal(frames.flatMap((row)=>row.animations).length, 0, `${name}: content boundary still animates`)
  assert.ok(frames.every((row)=>Math.abs(row.width-frames[0].width)<1 && Math.abs(row.height-frames[0].height)<1 && Math.abs(row.top-frames[0].top)<1), `${name}: frame changes geometry during transition`)
  motion.push({name,frames}); await shot(`切换-${name}`)
}
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.evaluate(() => window.interviewApi.secrets.set('custom', 'fixture-local-protocol-not-cloud'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
  await page.getByLabel('主简历编号', { exact: true }).fill('CV-UI'); await page.getByLabel('JD 编号', { exact: true }).fill('JD-UI')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click(); await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  const tabs = page.getByRole('navigation', { name: '本场准备分区' })
  await tabs.getByRole('button', { name: /补充材料/ }).click()
  const materials = page.getByRole('region', { name: '补充材料', exact: true })
  await materials.getByRole('button', { name: '应用材料并准备', exact: true }).click()
  assert.match(await materials.locator('.preparation-feedback').textContent(), /尚未选择/)
  await shot('01-empty-feedback')
  await materials.getByRole('checkbox').check()
  // A reversible fault in this test-owned profile, never in the user's data.
  assert.ok(profile.startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(profile).startsWith('sparkcue-0512-ui-'))
  await rename(stateFile, heldFile); await mkdir(stateFile); held = true
  await materials.getByRole('button', { name: '应用材料并准备', exact: true }).click()
  await until(() => materials.locator('.preparation-feedback').textContent(), (text) => /应用失败/.test(text), 'save failure not visible')
  assert.equal(await materials.getByRole('checkbox').isChecked(), true)
  assert.match(await tabs.textContent(), /补充材料 · 0 份/)
  await shot('02-save-failed-keeps-selection')
  await rmdir(stateFile); await rename(heldFile, stateFile); held = false
  await materials.getByRole('button', { name: '应用材料并准备', exact: true }).click()
  await materials.getByRole('button', { name: '查看准备结果', exact: true }).waitFor()
  assert.match(await materials.locator('.preparation-feedback').textContent(), /准备完成/)
  const first = (await page.evaluate(() => window.interviewApi.aiTasks.list())).find((row) => row.purpose === 'materials')
  await materials.getByRole('button', { name: '应用材料并准备', exact: true }).click()
  await until(() => materials.locator('.preparation-feedback').textContent(), (text) => /复用有效/.test(text), 'cache reuse not visible')
  await materials.getByRole('button', { name: '重新分析材料', exact: true }).click()
  await until(() => materials.locator('.preparation-feedback').textContent(), (text) => /准备完成/.test(text), 'force retry did not complete')
  const retry = (await page.evaluate(() => window.interviewApi.aiTasks.list())).find((row) => row.purpose === 'materials')
  assert.notEqual(first.id, retry.id); assert.equal(retry.cacheHit, false)
  await shot('03-ready-feedback')
  await materials.getByRole('checkbox').uncheck(); await materials.getByRole('button', { name: '移除全部补充材料', exact: true }).click()
  await until(() => materials.locator('.preparation-feedback').textContent(), (text) => /已移除全部/.test(text), 'remove not acknowledged')
  checks.push('empty-selection-save-failure-retry-cache-force-remove-and-current-task-feedback')

  await materials.locator('.ai-task-compact-trigger').click()
  await page.getByRole('button', { name: '补充材料准备厂商', exact: true }).click()
  await page.getByRole('option', { name: '本机材料协议夹具', exact: true }).click()
  const modelDialog = page.getByRole('dialog', { name: '补充材料准备与调用记录', exact: true })
  await until(() => modelDialog.textContent(), (text) => /已保存|已生效/.test(text), 'protocol model not saved')
  await modelDialog.getByRole('button', { name: '关闭', exact: true }).click()
  await materials.getByRole('checkbox').check(); await materials.getByRole('button', { name: '应用材料并准备', exact: true }).click()
  await until(() => Promise.resolve(transports.length), (count) => count > 0, 'no local transport')
  await materials.getByRole('button', { name: '取消本次准备', exact: true }).click()
  await until(() => materials.locator('.preparation-feedback').textContent(), (text) => /已取消/.test(text), 'cancellation not visible')
  await shot('04-protocol-cancelled')
  transportMode = 'normal'; heldResponses.splice(0).forEach(respond)
  await materials.getByRole('button', { name: '重新分析材料', exact: true }).click()
  await until(() => materials.locator('.preparation-feedback').textContent(), (text) => /准备完成/.test(text), 'protocol retry not ready')
  const protocol = (await page.evaluate(() => window.interviewApi.aiTasks.list())).find((row) => row.purpose === 'materials')
  assert.ok(protocol.actualCalls >= 2); assert.equal(protocol.phase, 'complete')
  const beforeStale = transports.length; transportMode = 'hold'
  await materials.getByRole('button', { name: '重新分析材料', exact: true }).click()
  await until(() => Promise.resolve(transports.length), (count) => count > beforeStale, 'stale probe never sent')
  await materials.locator('.ai-task-compact-trigger').click()
  await page.getByRole('button', { name: '补充材料准备厂商', exact: true }).click()
  await page.getByRole('option', { name: '演示模型（无需密钥）', exact: true }).click()
  await modelDialog.getByRole('button', { name: '关闭', exact: true }).click()
  transportMode = 'normal'; heldResponses.splice(0).forEach(respond)
  await until(() => materials.locator('.preparation-feedback').textContent(), (text) => /旧分析不再采用/.test(text), 'model change not marked stale')
  assert.equal((await materials.locator('.preparation-feedback').textContent()).includes('协议准备成功'), false)
  await until(() => materials.getByRole('checkbox').isEnabled(), Boolean, 'selection locked after stale task')
  await materials.getByRole('checkbox').uncheck()
  await materials.getByRole('button', { name: '移除全部补充材料', exact: true }).click()
  await until(() => materials.locator('.preparation-feedback').textContent(), (text) => /已移除全部/.test(text), 'stale preparation blocks removal')
  checks.push('local-http-wait-cancel-retry-and-late-response-isolation-after-model-change')

  await nav('设置'); await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  await page.getByRole('navigation', { name: 'AI 回答分区' }).getByRole('button', { name: '常用设置', exact: true }).click()
  await page.getByRole('button', { name: '启用自然口语方案', exact: true }).click()
  const model = page.getByRole('group', { name: '资料整理模型（后台准备）', exact: true })
  await model.waitFor(); assert.match(await model.textContent(), /不是语音识别模型/)
  await model.getByRole('button', { name: '资料整理模型（后台准备）', exact: true }).click()
  await page.getByRole('option', { name: 'demo-interview-model', exact: true }).click()
  await until(() => model.locator('..').textContent(), (text) => /已生效/.test(text), 'model save not acknowledged')
  await nav('实时面试'); await tabs.getByRole('button', { name: /声音与后台准备/ }).click()
  const preparation = page.getByLabel('强模型后台准备', { exact: true })
  await until(() => preparation.textContent(), (text) => /已就绪|已复用缓存/.test(text), 'automatic preparation not ready')
  await preparation.getByRole('button', { name: '重新准备', exact: true }).click()
  await until(() => preparation.textContent(), (text) => /已就绪/.test(text), 'manual preparation not ready')
  checks.push('model-purpose-visible-save-confirmation-and-automatic-preparation-with-manual-retry')

  for (const [width, height, zoom] of [[900,620,1],[1000,640,1],[1366,768,1],[1920,1080,1],[1366,768,1.25]]) {
    await app.evaluate(({ BrowserWindow }, size) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(size[0], size[1]); w.webContents.setZoomFactor(size[2]) }, [width,height,zoom])
    await nav('实时面试'); await tabs.getByRole('button', { name: /声音与后台准备/ }).click()
    const body = page.getByTestId('live-setup-body')
    await body.hover(); for (let i=0;i<5;i++) await page.mouse.wheel(0,600)
    await page.waitForTimeout(100)
    const metrics = await body.evaluate((element) => ({ top: element.scrollTop, max: element.scrollHeight-element.clientHeight, height: element.clientHeight }))
    assert.ok(metrics.height > 100 && metrics.max - metrics.top < 4, 'setup footer is not reachable by wheel')
    await inspect(`声音与后台准备-${width}-${zoom}`)
    for (const name of ['面试准备','资料库','历史复盘','设置','个人中心']) { await nav(name); await inspect(`${name}-${width}-${zoom}`) }
    if (width === 900) {
      await nav('设置'); await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
      for (const name of ['常用设置','AI 帮我写规则','十档规则','上下文与输出','预览与测试','历史版本']) {
        await page.getByRole('navigation', { name: 'AI 回答分区' }).getByRole('button', { name, exact: true }).click()
        const content = page.locator('.prompt-flat-content')
        await content.hover(); for (let i=0;i<5;i++) await page.mouse.wheel(0,800)
        await page.waitForTimeout(100)
        const metrics = await content.evaluate((element)=>({height:element.clientHeight,top:element.scrollTop,max:element.scrollHeight-element.clientHeight}))
        assert.ok(metrics.height > 90 && metrics.max-metrics.top < 4, `900px AI ${name}: controls unreachable`)
        await inspect(`AI-${name}-900`)
      }
    }
  }
  checks.push('six-roots-at-five-viewports-no-global-overflow-and-setup-bottom-reached-by-wheel')
  await app.evaluate(({ BrowserWindow }) => { const w=BrowserWindow.getAllWindows()[0]; w.webContents.setZoomFactor(1); w.setContentSize(1366,768); w.setFullScreen(true) })
  await nav('实时面试'); await tabs.getByRole('button', { name: /声音与后台准备/ }).click(); await inspect('声音与后台准备-全屏')
  await app.evaluate(async ({ BrowserWindow }) => {
    const w=BrowserWindow.getAllWindows()[0]
    if (w.isFullScreen()) await new Promise(resolve=>{w.once('leave-full-screen',resolve);w.setFullScreen(false)})
  })
  await page.waitForFunction(()=>innerWidth>=1278&&innerHeight>=797)
  await page.waitForTimeout(300)
  // Fullscreen restoration and its page zoom finish before measuring navigation.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  if (!process.argv.includes('--layout-only')) {
    for (const name of ['面试准备','资料库','历史复盘','设置','个人中心','实时面试']) {
      await inspectMotion(name, '.sidebar nav button', name)
    }
    await nav('设置')
    for(const name of ['模型连接','AI 回答','实时控制','数据与隐私','语音与设备']) await inspectMotion(`设置-${name}`, '[aria-label="设置入口"] [role=tab]', name)
    await page.getByRole('tab',{name:'AI 回答',exact:true}).click()
    for(const name of ['常用设置','AI 帮我写规则','十档规则','上下文与输出','预览与测试','历史版本']) await inspectMotion(`AI-${name}`, '[aria-label="AI 回答分区"] button', name)
    await nav('实时面试')
    for(const name of ['简历与 JD','补充材料','声音与后台准备']) await inspectMotion(`准备-${name}`, '[aria-label="本场准备分区"] button', name)
    // Exercise the asynchronous native-window route branch, including a final
    // request back to the currently visible route (the old early-return bug).
    await page.getByRole('button',{name:'极简面板',exact:true}).click()
    await page.evaluate(()=>['settings','documents','history'].forEach(destination=>window.dispatchEvent(new CustomEvent('sparkcue-navigate',{detail:{destination}}))))
    await until(()=>page.locator('.sidebar nav button[aria-current=page]').textContent(),text=>text.includes('历史复盘'),'last rapid route lost')
    await page.evaluate(()=>['settings','documents','history'].forEach(destination=>window.dispatchEvent(new CustomEvent('sparkcue-navigate',{detail:{destination}}))))
    await until(()=>page.locator('.sidebar nav button[aria-current=page]').textContent(),text=>text.includes('历史复盘'),'current route cannot supersede earlier navigation')
    checks.push('twenty-navigation-and-section-frame-samples-stable-and-latest-native-route-wins')
  }
  assert.deepEqual(errors, [])
  await writeFile(path.join(artifacts,'result.json'),JSON.stringify({passed:true,checks,geometry,motion,errors,scope:'isolated desktop; local demo and protocol only; no paid cloud or physical ASR quality claim'},null,2))
  console.log(JSON.stringify({passed:true,checks,scenes:geometry.length,artifacts}))
} catch(error) {
  await writeFile(path.join(artifacts,'failure.json'),JSON.stringify({checks,errors,message:String(error)},null,2))
  if(page) await shot('failure').catch(()=>{})
  throw error
} finally {
  if(held) { await rmdir(stateFile); await rename(heldFile,stateFile) }
  if(app) await app.close().catch(()=>{})
  server.closeAllConnections(); await new Promise((resolve) => server.close(resolve))
}
