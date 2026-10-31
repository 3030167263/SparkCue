import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve(import.meta.dirname,'..'),profile=await mkdtemp(path.join(tmpdir(),'sparkcue-0517-brand-'))
const artifacts=process.env.SPARKCUE_E2E_ARTIFACT_DIR||path.join(root,'work/0.5.17/brand'),report={passed:false,checks:[],themes:[]}
let app
try {
 await mkdir(artifacts,{recursive:true})
 await writeFile(path.join(profile,'window-privacy.json'),JSON.stringify({shortcut:'Control+Alt+Shift+F24'}))
 await writeFile(path.join(profile,'interview-state.json'),JSON.stringify({settings:{captureProtection:false,asr:{mode:'demo',localAutoStart:false}}}))
 app=await electron.launch({executablePath:process.env.E2E_EXECUTABLE||path.join(root,'dist/win-unpacked/windows.software.exe'),args:[`--user-data-dir=${profile}`],cwd:root,env:{...process.env,APPDATA:profile,LOCALAPPDATA:profile,INTERVIEW_COPILOT_USER_DATA:profile},timeout:60000})
 const page=await app.firstWindow()
 await page.getByTestId('window-chrome').waitFor()
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1586,994))
 for(const theme of ['clear','dark']) {
  await page.locator('.sidebar nav').getByRole('button',{name:'设置',exact:true}).click()
  await page.getByRole('tab',{name:'外观',exact:true}).click()
  await page.locator(`input[name='ui-theme'][value='${theme}']`).check()
  await page.waitForFunction(t=>document.documentElement.dataset.uiTheme===t,theme)
  await page.locator('.sidebar nav').getByRole('button',{name:'实时面试',exact:true}).click()
  await page.waitForTimeout(500)
  assert.equal(await page.title(),'SparkCue · 为面试来点灵感')
  assert.equal(await page.locator('.brand small').textContent(),'为面试来点灵感')
  assert.equal(await page.getByText('面试思路助手',{exact:true}).count(),0)
  const marks=await page.locator('.brand-mark img,.window-chrome-brand-mark img').evaluateAll(images=>images.map(image=>({loaded:image.complete&&image.naturalWidth>0,src:image.currentSrc,filter:getComputedStyle(image).filter})))
  assert.equal(marks.length,2);assert(marks.every(mark=>mark.loaded))
  assert(marks.every(mark=>mark.src.includes('sparkcue-mark')||mark.src.startsWith('data:image/svg+xml')))
  assert(marks.every(mark=>theme==='dark'?mark.filter.includes('invert(1)'):mark.filter==='none'))
  const file=path.join(artifacts,`${theme}.png`)
  const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayAwake:true})).toPNG().toString('base64'))
  await writeFile(file,Buffer.from(png,'base64'))
  if(process.argv.includes('--refresh-previews')) await writeFile(path.join(root,`src/renderer/src/assets/theme-${theme}-preview.png`),Buffer.from(png,'base64'))
  report.themes.push({theme,marks,file})
 }
 const ico=await readFile(path.join(root,'build/windows-application.ico'))
 assert.equal(ico.readUInt16LE(4),10)
 for(let i=0;i<10;i++){const start=6+i*16,offset=ico.readUInt32LE(start+12),size=ico[start]||256;assert.equal(ico.readUInt32BE(offset+16),size);assert.equal(ico.readUInt32BE(offset+20),size)}
 report.checks.push('双主题侧栏与顶栏均使用新线稿','深色主题白色线稿','窗口及侧栏统一新标语','10 档尺寸 Windows 图标')
 report.passed=true
} finally {
 await writeFile(path.join(artifacts,'result.json'),JSON.stringify(report,null,2))
 await app?.close().catch(()=>{})
 await rm(profile,{recursive:true,force:true})
}
console.log(JSON.stringify(report))
