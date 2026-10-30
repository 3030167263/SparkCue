import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root=path.resolve(import.meta.dirname,'..')
const profile=await mkdtemp(path.join(tmpdir(),'sparkcue-0517-dialog-'))
const artifacts=process.env.SPARKCUE_E2E_ARTIFACT_DIR||path.join(root,'work/0.5.17/dialog')
const native=process.argv.includes('--native')
const titlebarOnly=process.argv.includes('--titlebar-only')
const report={passed:false,native,checks:[],errors:[]}
let app
const assert=(condition,message)=>{if(!condition)throw new Error(message)}
try {
  await mkdir(artifacts,{recursive:true})
  await writeFile(path.join(profile,'interview-state.json'),JSON.stringify({settings:{captureProtection:false,asr:{mode:'demo',localAutoStart:false}},documents:[],sessions:[]}))
  app=await electron.launch({executablePath:process.env.E2E_EXECUTABLE||createRequire(import.meta.url)('electron'),args:process.env.E2E_EXECUTABLE?[`--user-data-dir=${profile}`]:[root],cwd:root,env:{...process.env,APPDATA:profile,LOCALAPPDATA:profile,INTERVIEW_COPILOT_USER_DATA:profile},timeout:60000})
  const page=await app.firstWindow()
  await app.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0];w.__qaMovement=[]
    for(const event of ['move','moved','will-move','show','restore','maximize','unmaximize'])w.on(event,(_event,bounds)=>w.__qaMovement.push({event,at:Date.now(),bounds:w.getBounds(),requestedBounds:bounds}))
    for(const method of ['setBounds','setPosition','center']){const original=w[method].bind(w);w[method]=(...args)=>{w.__qaMovement.push({method,at:Date.now(),args,stack:new Error().stack});return original(...args)}}
  })
  page.on('pageerror',error=>report.errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setContentSize(1366,768);w.setTitle('SparkCue · 0517 原生关闭验收')})
  const windowState=()=>app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return {maximized:w.isMaximized(),bounds:w.getBounds()}})
  for(const theme of titlebarOnly?[]:['clear','dark']) {
    await page.locator('.sidebar nav').getByRole('button',{name:'设置',exact:true}).click()
    await page.getByRole('tab',{name:'外观',exact:true}).click()
    await page.locator(`input[name='ui-theme'][value='${theme}']`).check()
    await page.locator('.sidebar nav').getByRole('button',{name:'实时面试',exact:true}).click()
    for(const maximized of [false,true]) {
      await app.evaluate(({BrowserWindow},max)=>{const w=BrowserWindow.getAllWindows()[0];max?w.maximize():w.unmaximize();w.setTitle('SparkCue · 0517 原生关闭验收')},maximized)
      try {
        await page.waitForFunction(max=>document.querySelector('.app-shell').classList.contains('window-maximized')===max&&innerWidth>=1278&&innerHeight>=797,maximized)
      } catch(error) {
        report.windowFailure={expectedMaximized:maximized,renderer:await page.evaluate(()=>({width:innerWidth,height:innerHeight,classes:document.querySelector('.app-shell')?.className})),native:await app.evaluate(({BrowserWindow,screen})=>{const w=BrowserWindow.getAllWindows()[0];return {maximized:w.isMaximized(),bounds:w.getBounds(),content:w.getContentSize(),zoom:w.webContents.getZoomFactor(),displays:screen.getAllDisplays().map(d=>({bounds:d.bounds,workArea:d.workArea,scaleFactor:d.scaleFactor}))}})}
        await page.screenshot({path:path.join(artifacts,'window-wait-failure.png')})
        throw error
      }
      await page.waitForTimeout(250)
      const trigger=page.getByRole('button',{name:/查看 10 档/})
      await trigger.click()
      const modal=page.locator('.grounding-strategy-dialog')
      await modal.waitFor()
      const before=await windowState()
      const style=await page.evaluate(()=>({chrome:getComputedStyle(document.querySelector('.window-chrome-drag')).webkitAppRegion,toolbar:getComputedStyle(document.querySelector('.live-toolbar')).webkitAppRegion,modal:getComputedStyle(document.querySelector('.grounding-strategy-dialog')).webkitAppRegion,navShadow:getComputedStyle(document.querySelector('.sidebar nav button.active')).boxShadow}))
      assert(style.chrome==='no-drag'&&style.toolbar==='no-drag'&&style.modal==='no-drag','模态弹窗未排除原生拖拽区')
      assert(style.navShadow==='none',`${theme} 侧栏仍有彩边修饰`)
      const png=await app.evaluate(async({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();return(await w.webContents.capturePage(undefined,{stayAwake:true})).toPNG().toString('base64')})
      report.captureStates??=[];report.captureStates.push({theme,maximized,before,afterCapture:await windowState()})
      await writeFile(path.join(artifacts,`${theme}-${maximized?'max':'normal'}-open.png`),Buffer.from(png,'base64'))
      console.log(`READY native=${native} theme=${theme} maximized=${maximized}`)
      if(!native)await page.getByRole('button',{name:'关闭资料约束策略',exact:true}).click()
      await modal.waitFor({state:'detached',timeout:native?600000:10000})
      const after=await windowState()
      assert(JSON.stringify(before)===JSON.stringify(after),`关闭弹窗改变了窗口：${JSON.stringify({before,after})}`)
      assert(await trigger.evaluate(node=>node===document.activeElement),'关闭后焦点未返回十档入口')
      await trigger.click();await page.keyboard.press('Escape');await modal.waitFor({state:'detached'})
      report.checks.push({theme,maximized,style,windowUnchanged:true,focusReturned:true,escape:true,native})
    }
  }
  if(native) {
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].unmaximize())
    await page.waitForFunction(()=>!document.querySelector('.app-shell')?.classList.contains('window-maximized'))
    console.log('READY native-titlebar-double-click')
    await page.waitForFunction(()=>document.querySelector('.app-shell')?.classList.contains('window-maximized'),undefined,{timeout:600000})
    report.checks.push({nativeTitlebarDoubleClick:true})
  }
  report.passed=report.errors.length===0
}catch(error){report.errors.push(error.message);throw error}
finally {
  if(app)report.movement=await app.evaluate(({BrowserWindow,screen})=>{const w=BrowserWindow.getAllWindows()[0];return{events:w?.__qaMovement,bounds:w?.getBounds(),displays:screen.getAllDisplays().map(d=>({bounds:d.bounds,workArea:d.workArea,scaleFactor:d.scaleFactor}))}}).catch(()=>undefined)
  await writeFile(path.join(artifacts,`result-${native?'native':'dom'}${titlebarOnly?'-titlebar':''}.json`),JSON.stringify(report,null,2))
  if(app)await app.close().catch(()=>{})
  await rm(profile,{recursive:true,force:true})
}
console.log(JSON.stringify(report,null,2))
