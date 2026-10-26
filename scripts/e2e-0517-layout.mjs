import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir,mkdtemp,readFile,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
const root=path.resolve(import.meta.dirname,'..'),profile=await mkdtemp(path.join(tmpdir(),'sparkcue-layout-'))
const baseline=process.argv.includes('--before'),folder=baseline?'layout-before':'layout-after',artifacts=process.env.SPARKCUE_E2E_ARTIFACT_DIR||path.join(root,'work/0.5.17',folder)
const report={passed:false,baseline,surfaces:[],errors:[]};let app,page
const nav=async name=>{await page.locator('.sidebar nav').getByRole('button',{name,exact:true}).click();await page.locator('.sidebar nav button[aria-current=page]').filter({hasText:name}).waitFor()}
async function inspect(name,width,height){
 const actualSize=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getContentSize())
 try { await page.waitForFunction(([w,h])=>Math.abs(innerWidth-w/Math.min(w/1280,h/800))<=2&&Math.abs(innerHeight-h/Math.min(w/1280,h/800))<=2,actualSize) }
 catch(error) { console.error(JSON.stringify({name,width,height,native:await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return{bounds:w.getBounds(),content:w.getContentSize(),zoom:w.webContents.getZoomFactor()}}),renderer:await page.evaluate(()=>({w:innerWidth,h:innerHeight,dpr:devicePixelRatio}))}));throw error }
 await page.waitForTimeout(130)
 const native=await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return{content:w.getContentSize(),zoom:w.webContents.getZoomFactor()}})
 const data=await page.evaluate(()=>{
  const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&!e.closest('[hidden],[aria-hidden="true"],.is-parked')&&getComputedStyle(e).visibility!=='hidden'}
  const modal=document.querySelector('[aria-modal="true"]');const nodes=[];const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
  while(walker.nextNode()){
   const node=walker.currentNode,e=node.parentElement;if(!node.textContent.trim()||!e||!visible(e)||!e.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})||(modal&&!modal.contains(e))||e.closest('script,style,option,.appearance-preview,.fluid-ink-backdrop'))continue
   const style=getComputedStyle(e);if(style.textOverflow==='ellipsis'||style.webkitLineClamp!=='none'&&Number(style.webkitLineClamp)>0)continue
   const range=document.createRange();range.selectNodeContents(node)
   for(const r of range.getClientRects())if(r.width>2&&r.height>2&&r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth){let clipped=false;for(let p=e;p;p=p.parentElement){const css=getComputedStyle(p),b=p.getBoundingClientRect();if(['hidden','auto','scroll','clip'].includes(css.overflowY)&&(r.top<b.top-1||r.bottom>b.bottom+1))clipped=true;if(['hidden','auto','scroll','clip'].includes(css.overflowX)&&(r.left<b.left-1||r.right>b.right+1))clipped=true}if(!clipped)nodes.push({e,text:node.textContent.trim().slice(0,55),rect:{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}})}
  }
  const overlaps=[]
  for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){const a=nodes[i],b=nodes[j];if(a.e===b.e||a.e.contains(b.e)||b.e.contains(a.e))continue;const w=Math.min(a.rect.right,b.rect.right)-Math.max(a.rect.x,b.rect.x),h=Math.min(a.rect.bottom,b.rect.bottom)-Math.max(a.rect.y,b.rect.y);if(w>3&&h>3)overlaps.push({a:a.text,b:b.text,aClass:a.e.className,bClass:b.e.className,w,h})}
  const readableAreas=[...document.querySelectorAll('.prompt-flat-content,.live-setup-body')].filter(visible).map(e=>({className:e.className,height:e.clientHeight}))
  return{readableAreas,width:innerWidth,height:innerHeight,rootOverflow:document.documentElement.scrollWidth>innerWidth+1,overlaps,scale:devicePixelRatio,sidebar:document.querySelector('.sidebar')?.getBoundingClientRect().width,font:getComputedStyle(document.querySelector('.brand strong')).fontSize,canvas:document.querySelector('[data-fluid-instance]')?.getAttribute('data-fluid-instance')}
 })
 const png=await app.evaluate(async({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];if(w.isMinimized())w.restore();w.show();w.focus();w.webContents.invalidate();return(await w.webContents.capturePage(undefined,{stayAwake:true})).toPNG().toString('base64')})
 await writeFile(path.join(artifacts,`${name}-${width}x${height}.png`),Buffer.from(png,'base64'))
 report.surfaces.push({name,nativeWidth:width,nativeHeight:height,native,...data})
 console.log(name,width,data.width,'overlaps',data.overlaps.length)
}
try{
 await mkdir(artifacts,{recursive:true})
 const doc=async(type,id,file)=>({id,rootId:id,version:1,shortId:id,name:type==='resume'?'简历-产品经理-需求分析与跨部门项目协作-最新确认版本.md':'岗位说明-人工智能产品经理-企业服务方向.md',type,content:await readFile(path.join(root,'docs/p0/fixtures',file),'utf8'),createdAt:1792859400000,metadata:type==='job-description'?{jobDescription:{companyName:'星云智研',jobTitle:'AI 产品经理'}}:undefined})
 await writeFile(path.join(profile,'window-privacy.json'),JSON.stringify({shortcut:'Control+Alt+Shift+F24'}))
 await writeFile(path.join(profile,'interview-state.json'),JSON.stringify({documents:[await doc('resume','CV-P0','resume.md'),await doc('job-description','JD-P0','job-description.md')],sessions:[],settings:{captureProtection:false,asr:{mode:'demo',localAutoStart:false}}}))
 app=await electron.launch({executablePath:process.env.E2E_EXECUTABLE||createRequire(import.meta.url)('electron'),args:process.env.E2E_EXECUTABLE?[`--user-data-dir=${profile}`]:[root],cwd:root,env:{...process.env,APPDATA:profile,LOCALAPPDATA:profile,INTERVIEW_COPILOT_USER_DATA:profile},timeout:60000})
 page=await app.firstWindow();page.on('pageerror',e=>report.errors.push(e.message));await page.getByTestId('window-chrome').waitFor()
 for(const theme of baseline||process.argv.includes('--quick')?['clear']:['clear','dark']){
  await nav('设置');await page.getByRole('tab',{name:'外观',exact:true}).click();await page.locator(`input[name='ui-theme'][value='${theme}']`).check()
  for(const [width,height]of baseline?[[900,620],[1100,700],[1280,800],[1586,994]]:[[900,620],[900,1080],[1024,768],[1136,640],[1280,800],[1586,994],[1920,1080],[1920,620]]){
   await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(...size),[width,height])
   for(const name of ['实时面试','面试准备','资料库','历史复盘','个人中心']){await nav(name);await inspect(`${theme}-${name}`,width,height)}
   await nav('设置')
   for(const name of ['语音与设备','模型连接','AI 回答','实时控制','数据与隐私','外观']){await page.getByRole('tab',{name,exact:true}).click();await inspect(`${theme}-设置-${name}`,width,height)}
   await nav('面试准备');await page.getByRole('button',{name:'新建准备',exact:true}).click()
   const workbench=page.getByTestId('preparation-workbench'), sections=workbench.getByRole('navigation',{name:'面试准备分区'})
   const inputs=await workbench.locator('input[aria-label="准备公司名称"],input[aria-label="准备岗位名称"]').evaluateAll(items=>items.map(e=>{const r=e.getBoundingClientRect();return{top:r.top,height:r.height}}))
   if(Math.abs(inputs[0].top-inputs[1].top)>1||Math.abs(inputs[0].height-inputs[1].height)>1)throw Error('本场准备输入框未对齐')
   for(const section of ['本场资料','模型与规则','公司信息','能力与预测题','试答']){await sections.getByRole('button',{name:section,exact:true}).click();await inspect(`${theme}-面试准备-${section}`,width,height)}
   await nav('实时面试')
   const grounding=await page.locator('.grounding-control').evaluate(e=>{const range=e.querySelector('input').getBoundingClientRect(),button=e.querySelector('button').getBoundingClientRect();return{right:range.right,left:button.left}})
   if(grounding.right>grounding.left-2)throw Error('档位滑杆与十档说明重叠')
   if(await page.locator('.global-hud').count())throw Error('装饰状态卡未删除')
   await page.getByRole('button',{name:/查看 10 档/}).click();await inspect(`${theme}-十档弹窗`,width,height);await page.keyboard.press('Escape')
  }
 }
 if(!baseline){
  await nav('实时面试')
  const role=page.locator('.role-input input');await role.fill('窗口缩放保留的目标岗位')
  if(await page.getByTestId('fluid-ink-backdrop').count())throw Error('已移除的水墨背景仍存在')
  report.resizeFrames=[]
  for(const width of [900,1017,1173,1339,1586,1920,1631,1280,937,1280]){
   await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,800),width)
   await page.waitForFunction(()=>innerWidth>=1278&&innerHeight>=797)
   const frame=await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return{width:w.getContentSize()[0],height:w.getContentSize()[1],zoom:w.webContents.getZoomFactor()}})
   if(Math.abs(frame.zoom-Math.min(frame.width/1280,frame.height/800))>.003)throw Error('窗口与内容未使用同一缩放比例')
   if(await role.inputValue()!=='窗口缩放保留的目标岗位')throw Error('缩放丢失输入')
   if(await page.getByTestId('fluid-ink-backdrop').count())throw Error('缩放恢复了已移除的水墨背景')
   report.resizeFrames.push(frame)
  }
  await page.locator('.answer-length-control').focus();await page.keyboard.press('ArrowDown')
  await page.getByRole('listbox').waitFor()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(900,620))
  await page.waitForTimeout(200)
  const menu=await page.getByRole('listbox').evaluate(e=>{const r=e.getBoundingClientRect();return{left:r.left,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight}})
  if(menu.left<0||menu.right>menu.width+1||menu.bottom>menu.height+1)throw Error('缩放后菜单越界')
  await page.keyboard.press('Escape')
  report.menu=menu
 }
 report.passed=report.errors.length===0&&report.surfaces.every(s=>!s.rootOverflow&&!s.overlaps.length&&s.readableAreas.every(a=>a.height>=96)&&s.width>=1278&&s.height>=797&&Math.abs(s.native.zoom-Math.min(s.native.content[0]/1280,s.native.content[1]/800))<.001)
}finally{await writeFile(path.join(artifacts,'result.json'),JSON.stringify(report,null,2));await app?.close().catch(()=>{});await rm(profile,{recursive:true,force:true})}
if(!baseline&&!report.passed)process.exitCode=1
