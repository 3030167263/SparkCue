import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-theme-review-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(root, 'work', 'ui-themes')
const report = { passed: false, surfaces: [], checks: [], errors: [] }
let app
let page
function assert(value, message) { if (!value) throw new Error(message) }
const nav = (name) => page.locator('.sidebar nav').getByRole('button').filter({hasText:name}).click()
async function launch() {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE?.trim() || require('electron'),
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 60_000 })
  page = await app.firstWindow()
  page.on('pageerror', (error) => report.errors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1586, 994))
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
}
async function theme(id) {
  await nav('设置')
  await page.getByRole('tab', { name: '外观', exact: true }).click()
  await page.locator(`input[name='ui-theme'][value='${id}']`).check()
  await page.waitForFunction((expected) => document.documentElement.dataset.uiTheme === expected, id)
}
async function captureWindow(target, filename) {
  const url = target.url()
  const png = await app.evaluate(async ({ BrowserWindow }, url) => {
    const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === url)
    if (!w) throw new Error('截图窗口不存在')
    if (w.isMinimized()) w.restore()
    w.showInactive(); w.webContents.invalidate()
    return (await w.webContents.capturePage(undefined, { stayAwake: true })).toPNG().toString('base64')
  }, url)
  await writeFile(filename, Buffer.from(png, 'base64'))
}
async function capture(name, target = page, audit = true) {
  await target.waitForTimeout(220)
  const themeId = await target.evaluate(() => document.documentElement.dataset.uiTheme ?? 'overlay')
  const entry = await target.evaluate(() => {
    const parse = (value) => { const n = value.match(/[\d.]+/g)?.map(Number); return n?.length >= 3 ? [n[0], n[1], n[2], n[3] ?? 1] : [0,0,0,0] }
    const blend = (front, back) => [0,1,2].map((i) => front[i] * front[3] + back[i] * (1 - front[3])).concat(1)
    const luminance = (colour) => colour.slice(0,3).map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }).reduce((s,v,i) => s + v * [.2126,.7152,.0722][i],0)
    const background = (node) => { const layers = []; for (let item = node; item; item = item.parentElement) layers.push(parse(getComputedStyle(item).backgroundColor)); return layers.reverse().reduce((back,front) => blend(front,back), [255,255,255,1]) }
    const visible = (node) => { const r = node.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && getComputedStyle(node).visibility !== 'hidden' && !node.closest('[aria-hidden="true"],[hidden],.is-parked') }
    const textRects = [], layoutOverlaps = []
    const modal = document.querySelector('[aria-modal="true"]')
    const popovers = [...document.querySelectorAll('.glass-select-popover,[role="listbox"]')].filter(visible)
    const walker = document.createTreeWalker(modal ?? document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node=walker.currentNode, owner=node.parentElement
      if (!node.textContent.trim() || !owner || !visible(owner) || !owner.checkVisibility({checkVisibilityCSS:true,checkOpacity:true}) || owner.closest('script,style,option')) continue
      const range=document.createRange();range.selectNodeContents(node)
      for (const r of range.getClientRects()) {
        if(r.width<3||r.height<3||r.top<0||r.left<0||r.right>innerWidth||r.bottom>innerHeight) continue
        const covered = popovers.some(p=>{const b=p.getBoundingClientRect();return !p.contains(owner)&&r.left<b.right&&r.right>b.left&&r.top<b.bottom&&r.bottom>b.top})
        if(covered) continue
        let clipped=false
        for(let p=owner;p;p=p.parentElement){const c=getComputedStyle(p),b=p.getBoundingClientRect();if(['hidden','auto','scroll','clip'].includes(c.overflowY)&&(r.top<b.top-1||r.bottom>b.bottom+1))clipped=true;if(['hidden','auto','scroll','clip'].includes(c.overflowX)&&(r.left<b.left-1||r.right>b.right+1))clipped=true}
        if(!clipped)textRects.push({owner,text:node.textContent.trim().slice(0,70),rect:r})
      }
    }
    for(let i=0;i<textRects.length;i++)for(let j=i+1;j<textRects.length;j++){
      const a=textRects[i],b=textRects[j]
      if(a.owner===b.owner||a.owner.contains(b.owner)||b.owner.contains(a.owner))continue
      const width=Math.min(a.rect.right,b.rect.right)-Math.max(a.rect.left,b.rect.left),height=Math.min(a.rect.bottom,b.rect.bottom)-Math.max(a.rect.top,b.rect.top)
      if(width>3&&height>3&&layoutOverlaps.length<50)layoutOverlaps.push({a:a.text,b:b.text,aClass:a.owner.className,bClass:b.owner.className,width,height})
    }
    const contrast = []
    const colouredSurfaces = []
    for (const node of document.querySelectorAll('body *')) {
      if (!(node instanceof HTMLElement) || !visible(node) || node.closest('button:disabled,input:disabled,select:disabled,textarea:disabled')) continue
      const style = getComputedStyle(node)
      const bg = parse(style.backgroundColor)
      if (bg[3] > .1 && Math.max(...bg.slice(0,3)) - Math.min(...bg.slice(0,3)) > 36 && !node.matches('button,.live-dot,.intent-review-badge') && !node.closest('.appearance-option')) colouredSurfaces.push({ tag: node.tagName, className: node.className, background: style.backgroundColor })
      const direct = [...node.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE).map((child) => child.textContent).join('').trim()
      if (direct.length < 2 || style.opacity === '0') continue
      const fg = parse(style.color), back = background(node)
      const a = luminance(blend(fg,back)), b = luminance(back)
      const ratio = (Math.max(a,b) + .05) / (Math.min(a,b) + .05)
      const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5) - .05) contrast.push({ text: direct.slice(0,85), className: node.className, ratio: +ratio.toFixed(2), color: style.color, background: back })
    }
    return { theme: document.documentElement.dataset.uiTheme, viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio}, font:getComputedStyle(document.body).fontFamily, layoutOverlaps, contrast, colouredSurfaces, horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      sidebar: document.querySelector('.sidebar') ? { background: getComputedStyle(document.querySelector('.sidebar')).backgroundColor, blur: getComputedStyle(document.querySelector('.sidebar')).backdropFilter } : null }
  })
  report.surfaces.push({ name, ...entry, audited: audit })
  if(entry.layoutOverlaps.length)await writeFile(path.join(artifacts,'layout-overlaps.json'),JSON.stringify(report.surfaces.filter(s=>s.layoutOverlaps?.length).map(s=>({theme:s.theme,name:s.name,overlaps:s.layoutOverlaps})),null,2))
  await captureWindow(target, path.join(artifacts, `${themeId}-${name}.png`))
  console.log(`[theme review] ${themeId}/${name}: contrast=${entry.contrast.length}, colour=${entry.colouredSurfaces.length}, overflow=${entry.horizontalOverflow}`)
}
async function captureScroll(name) {
  await capture(name)
  const scrollers = await page.evaluate(() => [...document.querySelectorAll('div,main,section,aside')].filter((node) => {
    const r=node.getBoundingClientRect()
    return node.scrollHeight > node.clientHeight + 40 && node.clientHeight > 120 && r.width > 150 && r.top < innerHeight && r.bottom > 0 && /auto|scroll/.test(getComputedStyle(node).overflowY) && !node.closest('[hidden],[aria-hidden="true"],.is-parked')
  }).map((node,i) => { node.dataset.themeReviewScroll=String(i); return {id:String(i),top:node.scrollTop,height:node.clientHeight,total:node.scrollHeight} }))
  for (const scroll of scrollers) {
    const steps = Math.min(6, Math.ceil(scroll.total / scroll.height))
    for(let step=1;step<=steps;step++) {
      await page.locator(`[data-theme-review-scroll='${scroll.id}']`).evaluate((node,offset)=>{node.scrollTop=offset}, Math.min(scroll.total,step*scroll.height*.85))
      await capture(`${name}-scroll${scroll.id}-${step}`)
    }
    await page.locator(`[data-theme-review-scroll='${scroll.id}']`).evaluate((node,top)=>{node.scrollTop=top;delete node.dataset.themeReviewScroll},scroll.top)
  }
}
async function inspectPractice() {
  const again = page.getByRole('button',{name:'再次练习',exact:true})
  if(await again.isVisible()) await again.click()
  const setup=page.getByTestId('directed-practice-setup')
  await setup.waitFor()
  await captureScroll('practice-config')
  await setup.getByRole('button',{name:'3 题',exact:true}).click()
  const direction=setup.getByLabel('本次主方向')
  if(!(await direction.inputValue()).trim()) await direction.fill('跨团队项目推进')
  await setup.locator('.practice-setup-footer > button').click()
  const plan=page.getByTestId('directed-practice-plan')
  await plan.waitFor()
  await captureScroll('practice-plan')
  await plan.getByRole('button',{name:'确认并开始'}).click()
  for(let i=0;i<3;i++) {
    const running=page.getByTestId('directed-practice-running')
    await running.waitFor()
    await running.locator('.practice-workbench-header p').filter({hasText:`第 ${i+1}/3 题`}).waitFor()
    // The running store update precedes the async save's resetAnswer callback.
    // Wait for that transition to finish before acting as a user would.
    await running.getByRole('button',{name:'取消练习',exact:true}).waitFor()
    await page.waitForFunction(() => !document.querySelector('[data-testid="directed-practice-running"] .practice-workbench-header button')?.disabled)
    await running.locator('textarea').fill('我负责梳理客户服务智能体的需求。我先访谈用户，明确验收标准，再与研发一起拆解任务。我每周同步进展和风险，最后按上线记录核对结果。后续我会更早验证核心流程。')
    if(i===0) await captureScroll('practice-answering')
    await running.getByRole('button',{name:'保存并进入下一题'}).click()
  }
  await page.getByTestId('directed-practice-review').waitFor()
  await captureScroll('practice-review')
}
async function inspectSimulation() {
  const runtime=page.getByTestId('simulation-runtime')
  const setup=page.getByTestId('simulation-plan-setup')
  const again=page.getByRole('button',{name:'再次模拟',exact:true})
  if(await again.isVisible()) await again.click()
  if(await setup.isVisible()) {
    await setup.getByRole('button',{name:'30 分钟',exact:true}).click()
    await setup.locator('.simulation-setup-footer > button').click()
    const preview=page.getByTestId('simulation-plan-preview')
    await preview.waitFor().catch(async (error) => { console.error(await setup.innerText()); throw error })
    await captureScroll('simulation-plan')
    await preview.getByRole('button',{name:'确认并保存计划'}).click()
    await preview.getByRole('button',{name:'开始模拟',exact:true}).click()
  }
  await runtime.waitFor()
  await captureScroll('simulation-runtime')
  const answering=runtime.getByRole('button',{name:/开始.*回答|开始作答/}).first()
  if(await answering.isVisible())await answering.click()
  const text=runtime.locator('textarea').first()
  if(await text.isVisible()) {
    await text.fill('我负责明确用户需求、拆分任务和核对验收结果。我先组织访谈，再和研发确认优先级，并在每次迭代后回看用户反馈。')
    await captureScroll('simulation-answering')
  }
  await runtime.getByRole('button',{name:'结束模拟',exact:true}).click()
  await capture('simulation-end-confirm')
  await runtime.getByRole('button',{name:'确认结束',exact:true}).click()
  await page.waitForTimeout(500)
  await captureScroll('simulation-review')
}
async function inspectLive() {
  await nav('实时面试')
  await page.locator('.live-setup-tabs button').first().click()
  await page.getByLabel('主简历编号',{exact:true}).fill('CV-P0')
  await page.getByLabel('JD 编号',{exact:true}).fill('JD-P0')
  await page.getByRole('button',{name:'识别并校验资料',exact:true}).click()
  await page.getByText('资料已准备就绪',{exact:true}).waitFor()
  await page.getByRole('button',{name:'开始面试',exact:true}).click()
  await page.locator('.final-answer .answer-text').waitFor({timeout:20_000})
  await captureScroll('live-running')
  await page.getByRole('button',{name:'暂停转写',exact:true}).click()
  await capture('live-paused-transcription')
  await page.getByRole('button',{name:'恢复转写',exact:true}).click()
  await page.getByRole('button',{name:'暂停生成',exact:true}).click()
  await capture('live-paused-generation')
  await page.getByRole('button',{name:'恢复生成',exact:true}).click()
  await page.getByRole('button',{name:'实时回答种类',exact:true}).click()
  await capture('live-answer-menu')
  await page.keyboard.press('Escape')
  await page.getByTitle('查看 AI 实际收到的内容').click()
  await captureScroll('live-prompt-trace')
  await page.locator('.prompt-trace-dialog-layer').getByRole('button',{name:/关闭/}).first().click()
  const before=await page.locator('.final-answer .answer-text').innerText()
  const draft='保留未提交的测试输入'
  await page.getByPlaceholder('输入测试问题…').fill(draft)
  const current=await page.evaluate(()=>document.documentElement.dataset.uiTheme)
  const next=current==='clear'?'dark':'clear'
  await theme(next)
  await page.getByTestId('active-interview-dock').waitFor()
  await capture('live-cross-page-dock')
  await page.getByTestId('active-interview-dock').click()
  assert(await page.getByPlaceholder('输入测试问题…').inputValue()===draft,'切换主题丢失未提交输入')
  assert((await page.locator('.final-answer .answer-text').innerText()).includes(before),'切换主题丢失回答')
  await theme(current)
  await page.getByTestId('active-interview-dock').click()
  await page.getByRole('button',{name:'极简面板',exact:true}).click()
  let overlay
  for(let i=0;i<100;i++){overlay=app.windows().find((window)=>window.url().includes('surface=overlay'));if(overlay)break;await page.waitForTimeout(100)}
  if(!overlay)console.error(JSON.stringify({native:await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().map(w=>({id:w.id,bounds:w.getBounds(),size:w.getContentSize(),min:w.getMinimumSize(),zoom:w.webContents.getZoomFactor(),max:w.isMaximized(),full:w.isFullScreen()}))),error:await page.locator('.error-banner').allTextContents()}))
  assert(overlay,'极简窗口未创建')
  const overlayZoom=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('surface=overlay'))?.webContents.getZoomFactor())
  assert(overlayZoom===1,'主窗口缩放泄漏到透明极简窗口')
  await overlay.getByTestId('transparent-interview').waitFor()
  const originalMode=await overlay.evaluate(()=>document.documentElement.classList.contains('transparent-on-dark'))
  const modes=[originalMode,!originalMode]
  for(const mode of modes){
    if(await overlay.evaluate(()=>document.documentElement.classList.contains('transparent-on-dark'))!==mode) await overlay.getByRole('button',{name:/切为.*底配色/}).click()
    const actual=await overlay.evaluate(()=>({root:getComputedStyle(document.documentElement).backgroundColor,body:getComputedStyle(document.body).backgroundColor,theme:document.documentElement.dataset.uiTheme,columns:document.querySelectorAll('.transparent-column').length}))
    assert(actual.root==='rgba(0, 0, 0, 0)'&&actual.body==='rgba(0, 0, 0, 0)'&&!actual.theme&&actual.columns===3,`极简透明窗口被主主题覆盖：${JSON.stringify(actual)}`)
    await captureWindow(overlay,path.join(artifacts,`${current}-compact-${mode?'dark':'light'}.png`))
    report.checks.push(`${current}主主题下极简窗口${mode?'深底':'浅底'}配色、三栏、透明根节点`)
  }
  if(await overlay.evaluate(()=>document.documentElement.classList.contains('transparent-on-dark'))!==originalMode)await overlay.getByRole('button',{name:/切为.*底配色/}).click()
  await overlay.getByRole('button',{name:'完整面板',exact:true}).click()
  await page.getByRole('button',{name:'结束面试',exact:true}).click()
  await page.getByRole('heading',{name:'历史面试',exact:true}).waitFor()
  await captureScroll('live-history-review')
  report.checks.push(`${current}实时开始/暂停/恢复/跨页切换主题/输入保留/极简恢复/结束复盘`)
}
async function createProject() {
  await nav('面试准备')
  await page.locator('.projects-page .primary-button,.project-list-panel .icon-button').first().click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('星云智研')
  await wizard.locator('.project-form-grid input').nth(1).fill('AI 产品经理')
  await capture('project-wizard-company')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-form-grid input').nth(0).fill('一面')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'CV-P0' }).click()
  await capture('project-wizard-resume')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'JD-P0' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'MAT-P0' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByText('必需资料齐全且可读').waitFor()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await capture('project-wizard-confirm')
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })
}
async function inspectRootsAndSubpages(id) {
  await theme(id)
  await capture('appearance')
  await page.getByRole('button',{name:'关闭窗口',exact:true}).hover()
  await capture('window-close-hover')
  await page.mouse.move(400,200)
  for (const name of ['语音与设备','模型连接','实时控制','数据与隐私','AI 回答']) {
    await page.getByRole('tab', { name, exact: true }).click()
    await captureScroll(`settings-${name}`)
    if (name === '语音与设备') {
      const tabs = page.getByRole('tablist', { name: '语音与设备分类' }).getByRole('tab')
      for (let i=0;i<await tabs.count();i++) { await tabs.nth(i).click(); await capture(`speech-${i}`) }
    }
    if(name==='数据与隐私') {
      const dataTabs=page.getByRole('tablist',{name:'数据与隐私功能'}).getByRole('tab')
      for(let i=0;i<await dataTabs.count();i++) {await dataTabs.nth(i).click();await captureScroll(`data-privacy-${i}`)}
      await page.getByRole('button',{name:'查看并确认删除',exact:true}).click()
      await capture('data-delete-confirmation')
      await page.getByRole('alertdialog',{name:'确认删除全部本地业务数据'}).getByRole('button',{name:'取消',exact:true}).click()
    }
    if (name === 'AI 回答') {
      const buttons = page.locator('.prompt-flat-nav button')
      for (let i=0;i<await buttons.count();i++) { await buttons.nth(i).click(); await captureScroll(`ai-${i}`) }
    }
  }
  await nav('个人中心')
  for (const tab of ['经历画像','表达偏好与学习']) {
    await page.getByRole('tab', { name: tab, exact: true }).click(); await captureScroll(`personal-${tab}`)
    if(tab==='经历画像') {
      const details=page.getByRole('button',{name:/查看.*条|查看推断依据|查看.*关联题目/}).first()
      if(await details.isVisible()){await details.click();await captureScroll('profile-detail');await page.getByRole('button',{name:'关闭详情'}).click()}
    }
  }
  const speechTabs = page.locator('.personal-expression-panel [role="tab"]')
  for (let i=0;i<await speechTabs.count();i++) { await speechTabs.nth(i).click(); await capture(`speech-style-${i}`) }
  await speechTabs.first().click()
  await page.getByRole('button',{name:'清空个人表达',exact:true}).click()
  await capture('speech-clear-confirmation')
  await page.getByRole('button',{name:'取消清空',exact:true}).click()
  await nav('资料库')
  const tabs = page.locator('.view-frame-documents .page-section-tabs [role="tab"]')
  for (let i=0;i<await tabs.count();i++) { await tabs.nth(i).click(); await capture(`documents-${i}`) }
  await tabs.first().click()
  await page.getByRole('button',{name:'共享题库',exact:true}).click()
  await captureScroll('shared-question-bank')
  await page.getByRole('button',{name:'关闭共享题库',exact:true}).click()
  await page.getByRole('button', { name: '查看内容', exact: true }).first().click()
  await page.getByRole('dialog').waitFor()
  await capture('document-preview')
  const previewTabs = page.getByRole('dialog').locator('.document-preview-tabs button')
  for (let i=0;i<await previewTabs.count();i++) { await previewTabs.nth(i).click(); await captureScroll(`document-preview-${i}`) }
  await previewTabs.nth(1).click()
  const edit=page.getByRole('button',{name:'编辑并创建新版本',exact:true})
  if(await edit.isVisible()){await edit.click();await captureScroll('document-version-editor');await page.getByRole('dialog').getByRole('button',{name:'取消',exact:true}).click()}
  await page.getByRole('button', { name: '关闭资料预览' }).click()
  await nav('历史复盘'); await capture('history')
  await nav('面试准备')
  for (const tab of ['总览','能力卡片','岗位匹配','准备任务','定向练习','模拟面试','正式记录']) {
    await page.locator('.project-section-tabs').getByRole('tab', { name: tab, exact: true }).click()
    if (tab === '能力卡片' && await page.getByRole('button', { name: '扫描并生成候选卡片' }).isVisible()) {
      await page.getByRole('button', { name: '扫描并生成候选卡片' }).click()
      await page.getByText(/张候选卡片/).waitFor()
    }
    if (tab === '岗位匹配' && await page.getByRole('button', { name: '生成岗位匹配矩阵', exact: true }).isVisible()) await page.getByRole('button', { name: '生成岗位匹配矩阵', exact: true }).click()
    await captureScroll(`project-${tab}`)
    if(tab==='定向练习' && true) await inspectPractice()
    if(tab==='模拟面试' && true) await inspectSimulation()
    if(tab==='准备任务'){
      await page.getByRole('button',{name:'新建任务',exact:true}).click()
      await captureScroll('preparation-task-dialog')
      await page.getByRole('dialog',{name:'新建准备任务'}).getByRole('button',{name:'取消',exact:true}).click()
    }
  }
  await nav('实时面试')
  await capture('live-ready')
  await inspectReadyControls(id)
  const setupTabs = page.locator('.live-setup-tabs button')
  for (let i=0;i<await setupTabs.count();i++) { await setupTabs.nth(i).click(); await capture(`live-setup-${i}`) }
  await setupTabs.first().click()
  await page.getByRole('button',{name:'本场面试形式',exact:true}).click()
  await captureScroll('interview-form-dialog')
  await page.getByRole('button',{name:'关闭面试形式',exact:true}).click()
  await page.getByRole('button', { name: '查看 10 档资料约束策略' }).click()
  await capture('grounding-dialog')
  await page.getByRole('button', { name: '关闭资料约束策略' }).click()
  await page.getByRole('button', { name: '回答模型', exact: true }).click()
  await capture('model-dialog')
  await page.locator('.document-preview-layer').getByRole('button', { name: /关闭/ }).first().click()
  await inspectLive()
}
async function inspectReadyControls(id) {
  const roleInput=page.getByLabel('目标岗位',{exact:true})
  await roleInput.focus()
  await capture('live-role-focus')
  const focus=await roleInput.evaluate((node)=>({border:getComputedStyle(node).borderWidth,shadow:getComputedStyle(node).boxShadow,outline:getComputedStyle(node).outlineWidth,outer:getComputedStyle(node.parentElement).boxShadow}))
  if(true)assert(focus.border==='0px'&&focus.shadow==='none'&&focus.outline==='0px'&&focus.outer!=='none',`${id} 目标岗位出现重复焦点框：${JSON.stringify(focus)}`)
  const answerMenu=page.getByRole('button',{name:'回答种类',exact:true})
  await answerMenu.focus()
  await page.keyboard.press('ArrowDown')
  await page.getByRole('listbox').waitFor()
  await capture('ready-answer-keyboard-menu')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(160)
  assert(await answerMenu.evaluate((node)=>node===document.activeElement),`${id} 关闭下拉后焦点未返回触发按钮`)
}
try {
  await mkdir(artifacts, { recursive: true })
  await writeFile(path.join(profile,'window-privacy.json'),JSON.stringify({shortcut:'Control+Alt+Shift+F24'}))
  const fixture = async (name) => readFile(path.join(root,'docs','p0','fixtures',name),'utf8')
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ documents: [
    { id:'resume-p0',rootId:'resume-p0',version:1,shortId:'CV-P0',contentHash:'theme-resume',name:'林晓验收简历.md',type:'resume',content:await fixture('resume.md'),createdAt:1792859400000 },
    { id:'jd-p0',rootId:'jd-p0',version:1,shortId:'JD-P0',contentHash:'theme-jd',name:'AI 产品经理 JD.md',type:'job-description',content:await fixture('job-description.md'),createdAt:1792859401000,metadata:{jobDescription:{companyName:'星云智研',jobTitle:'AI 产品经理',jobRequirements:'产品需求研究与版本交付',source:'user-edited'}} },
    { id:'material-p0',rootId:'material-p0',version:1,shortId:'MAT-P0',contentHash:'theme-material',name:'客户服务智能体项目.md',type:'project',content:await fixture('project-material.md'),createdAt:1792859402000 }
  ], sessions:[],importFeedback:[],settings:{captureProtection:false,asr:{mode:'demo',localAutoStart:false}} }), 'utf8')
  await launch()
  assert(await page.evaluate(() => document.documentElement.dataset.uiTheme) === 'clear','旧设置无主题字段时没有默认清晰灰白')
  await createProject()
  if(process.argv.includes('--simulation-only')) {
    await page.locator('.project-section-tabs').getByRole('tab',{name:'岗位匹配',exact:true}).click()
    await page.getByRole('button',{name:'生成岗位匹配矩阵',exact:true}).click()
    await page.locator('.project-section-tabs').getByRole('tab',{name:'模拟面试',exact:true}).click()
    await inspectSimulation()
  }
  for (const id of ['clear','dark']) {
    if(process.argv.includes('--simulation-only')) break
    if(process.argv.includes('--controls-only')) { await theme(id); await nav('实时面试'); await inspectReadyControls(id) }
    else if(process.argv.includes('--live-only')) { await theme(id); await inspectLive() }
    else await inspectRootsAndSubpages(id)
  }
  if(!process.argv.includes('--live-only')&&!process.argv.includes('--simulation-only')) {
    for(const id of ['clear','dark']) {
      await theme(id)
      assert(await page.getByTestId('fluid-ink-backdrop').count()===0,'已删除的水墨背景仍存在')
      assert(await page.locator('.global-hud').count()===0,'装饰状态卡仍存在')
      await nav('实时面试')
      for(const [width,height]of [[1366,768],[1920,1080]]) {
        await app.evaluate(({BrowserWindow},{width,height})=>BrowserWindow.getAllWindows()[0].setContentSize(width,height),{width,height})
        await capture(`viewport-${width}x${height}`)
      }
    }
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1586,994))
    report.checks.push('1366×768 与 1920×1080 窗口检查','灰白/深灰两套主题；无水墨画布和装饰状态卡')
  }
  await theme('dark')
  await app.close(); app = undefined
  await launch()
  assert(await page.evaluate(() => document.documentElement.dataset.uiTheme) === 'dark','重启未恢复主题')
  report.checks.push('旧设置默认灰白','双主题可切换','重启恢复深灰','根页面/二级/三级页面截图与对比度扫描')
  report.passed = !report.errors.length && report.surfaces.filter((item) => item.audited).every((item) => !item.contrast.length && !item.horizontalOverflow && !item.layoutOverlaps.length)
  await writeFile(path.join(artifacts,'review.json'),JSON.stringify(report,null,2),'utf8')
  console.log(JSON.stringify({passed:report.passed,surfaces:report.surfaces.length,errors:report.errors},null,2))
  assert(report.passed,'主题审查存在未解决的对比度、溢出或页面错误，请检查 review.json')
} catch (error) {
  report.errors.push(error.message)
  if (page && !page.isClosed()) await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{})
  await writeFile(path.join(artifacts,'review.json'),JSON.stringify(report,null,2),'utf8')
  throw error
} finally {
  if(app) await app.close().catch(()=>{})
  await rm(profile,{recursive:true,force:true})
}
