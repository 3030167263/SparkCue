import { _electron as electron } from 'playwright-core'
import { WebSocket } from 'ws'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve(import.meta.dirname,'..'), profile=await mkdtemp(path.join(tmpdir(),'sparkcue-0517-voice-'))
const artifacts=process.env.SPARKCUE_E2E_ARTIFACT_DIR||path.join(root,'work','0.5.17','voiceprint'), endpoint='ws://127.0.0.1:10197'
const wav=await readFile(path.join(root,'work','phase10-tts-question.wav'))
const report={passed:false,build:process.env.E2E_EXECUTABLE?'win-unpacked':'source',syntheticAudio:true,physicalMicrophoneValidated:false,biometricAccuracyMeasured:false,events:[],checks:[]}
let app,page
const profiles=[]
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function command(operation,profileId) {
  const ws=new WebSocket(endpoint,'binary')
  try{return await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{ws.close();reject(new Error(`声纹控制超时：${operation}`))},10000)
    ws.on('open',()=>ws.send(JSON.stringify({voiceprint:{operation,profile_id:profileId}})))
    ws.on('error',reject)
    ws.on('message',bytes=>{const event=JSON.parse(String(bytes));if(event.type==='voiceprint'){clearTimeout(timer);resolve(event)}})
  })}finally{ws.close()}
}
try {
  await mkdir(artifacts,{recursive:true})
  const docs=await Promise.all([['resume-p0','CV-P0','resume','resume.md'],['jd-p0','JD-P0','job-description','job-description.md']].map(async([id,shortId,type,file])=>({id,rootId:id,shortId,type,version:1,contentHash:id,name:file,createdAt:Date.now(),content:await readFile(path.join(root,'docs','p0','fixtures',file),'utf8'),metadata:type==='job-description'?{jobDescription:{companyName:'验收公司',jobTitle:'产品经理',source:'user-edited'}}:undefined})))
  await writeFile(path.join(profile,'interview-state.json'),JSON.stringify({documents:docs,sessions:[],settings:{captureProtection:false,asr:{mode:'local-funasr',localDevice:'cpu',localEndpoint:endpoint,localAutoStart:false,localAutoRestart:false,audioRouting:'phone',phoneVoiceprintEnabled:true}}}))
  // Keep installed engines/cache. Only application data is isolated.
  app=await electron.launch({executablePath:process.env.E2E_EXECUTABLE||createRequire(import.meta.url)('electron'),args:process.env.E2E_EXECUTABLE?[`--user-data-dir=${profile}`]:[root],cwd:root,env:{...process.env,INTERVIEW_COPILOT_USER_DATA:profile},timeout:60000})
  page=await app.firstWindow()
  const errors=[];page.on('pageerror',error=>errors.push(error.message))
  page.on('websocket',ws=>{
    if(ws.url().replace(/\/$/,'')!==endpoint)return
    ws.on('framesent',({payload})=>{if(typeof payload==='string'){try{const event=JSON.parse(payload);if(event.voiceprint?.operation==='enroll')profiles.push(event.voiceprint.profile_id)}catch{}}})
    ws.on('framereceived',({payload})=>{if(typeof payload==='string'){try{const event=JSON.parse(payload);if(event.type==='voiceprint'&&event.status!=='recording'){report.events.push(event);console.log('Voiceprint:',event.status,event.message??'')}}catch{}}})
  })
  await page.getByTestId('window-chrome').waitFor()
  await page.evaluate(base64=>{
    const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    window.__voiceTestTracks=[]
    navigator.mediaDevices.getUserMedia=async constraints=>{
      if(!constraints.audio)return original(constraints)
      const context=new AudioContext(), bytes=Uint8Array.from(atob(base64),value=>value.charCodeAt(0))
      const buffer=await context.decodeAudioData(bytes.buffer), source=context.createBufferSource(), destination=context.createMediaStreamDestination()
      source.buffer=buffer;source.loop=true;source.connect(destination);await context.resume();source.start()
      for(const track of destination.stream.getTracks()){
        window.__voiceTestTracks.push(track)
        const stop=track.stop.bind(track);track.stop=()=>{stop();try{source.stop()}catch{}void context.close().catch(()=>{})}
      }
      return destination.stream
    }
  },wav.toString('base64'))
  await page.locator('.live-setup-tabs button').filter({hasText:'声音与后台准备'}).click()
  const setup=page.getByTestId('phone-voiceprint-setup')
  await setup.waitFor()
  console.log('Waiting for installed CPU models and voiceprint prewarm')
  await setup.getByRole('button',{name:'开始注册',exact:true}).waitFor({timeout:240000})
  await page.waitForFunction(()=>!document.querySelector('[data-testid="phone-voiceprint-setup"] .primary-button')?.disabled,undefined,{timeout:240000})
  await setup.getByRole('button',{name:'开始注册',exact:true}).click()
  await page.waitForFunction(()=>window.__voiceTestTracks?.length>0,undefined,{timeout:60000})
  await setup.getByRole('button',{name:'取消注册',exact:true}).click()
  await setup.getByText(/注册已取消/).waitFor()
  assert(await page.evaluate(()=>window.__voiceTestTracks.every(track=>track.readyState==='ended')),'取消后麦克风采样未停止')
  const cancelled=profiles.at(-1)
  if(cancelled)assert.equal((await command('verify',cancelled)).status,'missing')
  report.checks.push('cancel-stops-capture-and-cleans-profile')
  await setup.getByRole('button',{name:'开始注册',exact:true}).click()
  await setup.getByText(/本人声纹已就绪/).waitFor({timeout:90000})
  const profileId=profiles.at(-1);assert(profileId)
  assert.equal((await command('verify',profileId)).status,'ready')
  report.checks.push('real-eres2net-registration-and-retry','real-verification-profile-ready')
  await page.screenshot({path:path.join(artifacts,'registered.png'),scale:'css'})
  await page.locator('.live-setup-tabs button').filter({hasText:'简历与 JD'}).click()
  await page.getByLabel('主简历编号',{exact:true}).fill('CV-P0');await page.getByLabel('JD 编号',{exact:true}).fill('JD-P0')
  await page.getByRole('button',{name:'识别并校验资料',exact:true}).click();await page.getByText('资料已准备就绪',{exact:true}).waitFor()
  await page.getByRole('button',{name:'开始面试',exact:true}).click()
  const until=Date.now()+60000
  while(Date.now()<until&&!report.events.some(event=>event.status==='classified'&&event.speaker==='candidate'))await pause(250)
  assert(report.events.some(event=>event.status==='classified'&&event.speaker==='candidate'),'真实声纹模型未将同一合成声音标为本人')
  report.checks.push('real-same-source-classification')
  await page.getByRole('button',{name:'结束面试',exact:true}).click()
  await pause(2000)
  assert.equal((await command('verify',profileId)).status,'missing')
  report.checks.push('end-interview-cleans-profile')
  assert.deepEqual(errors,[])
  report.passed=true
}catch(error){report.error=error.stack;if(page){await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});await writeFile(path.join(artifacts,'failure.txt'),await page.locator('body').innerText().catch(()=>''))}throw error}
finally{
  for(const id of profiles)await command('clear',id).catch(()=>{})
  if(app){if(page)await page.evaluate(()=>window.interviewApi.localAsr.stop()).catch(()=>{});await app.close().catch(()=>{})}
  const json=JSON.stringify(report,null,2)
  await writeFile(path.join(artifacts,'result.json'),json);await writeFile(path.join(artifacts,`result-${Date.now()}.json`),json);await rm(profile,{recursive:true,force:true})
}
console.log(JSON.stringify(report,null,2))
