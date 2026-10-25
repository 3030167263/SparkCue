import { _electron as electron } from 'playwright-core'
import { WebSocket } from 'ws'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
const root=path.resolve(import.meta.dirname,'..'), artifacts=path.join(root,'work/0.5.17/asr-codeswitch')
const profile=await mkdtemp(path.join(tmpdir(),'sparkcue-0517-mixed-')),endpoint='ws://127.0.0.1:10198'
const report={pipelinePassed:false,syntheticAudio:true,physicalMicrophoneTested:false,humanAccuracyMeasured:false,accuracyThresholdApplied:false,device:'cpu',models:['paraformer-zh-streaming','paraformer-zh'],samples:[]}
let app
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const normal=text=>text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
function distance(a,b){let previous=Array.from({length:b.length+1},(_,i)=>i);for(let i=0;i<a.length;i++){const next=[i+1];for(let j=0;j<b.length;j++)next.push(Math.min(next[j]+1,previous[j+1]+1,previous[j]+(a[i]===b[j]?0:1)));previous=next}return previous[b.length]}
function pcm(wav){let offset=12,format,data;while(offset+8<=wav.length){const id=wav.toString('ascii',offset,offset+4),size=wav.readUInt32LE(offset+4);if(id==='fmt ')format={encoding:wav.readUInt16LE(offset+8),channels:wav.readUInt16LE(offset+10),rate:wav.readUInt32LE(offset+12),bits:wav.readUInt16LE(offset+22)};if(id==='data')data=wav.subarray(offset+8,offset+8+size);offset+=8+size+(size%2)}if(!data||format.encoding!==1||format.channels!==1||format.rate!==16000||format.bits!==16)throw new Error('验收 WAV 必须为 16kHz mono PCM16');return data}
async function transcribe(sample){
  const data=pcm(await readFile(path.join(artifacts,`${sample.id}.wav`))),messages=[]
  const ws=new WebSocket(endpoint,'binary');let firstAt,start,lastAt=Date.now(),stoppedAt
  const finals=[];let partial='',error
  ws.on('message',bytes=>{const event=JSON.parse(String(bytes));lastAt=Date.now();messages.push({at:lastAt,...event});if(event.error)error=String(event.error);if(event.text){firstAt??=lastAt;if(event.is_final)finals.push(event.text);else partial=event.text}})
  await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject)})
  try{
    ws.send(JSON.stringify({mode:'2pass',chunk_size:[8,8,4],chunk_interval:10,audio_fs:16000,is_speaking:true,wav_name:sample.id,diagnostics:true}))
    start=Date.now()
    for(let offset=0;offset<data.length;offset+=3200){ws.send(data.subarray(offset,offset+3200));await pause(100)}
    for(let i=0;i<6;i++){ws.send(Buffer.alloc(3200));await pause(100)}
    stoppedAt=Date.now();ws.send(JSON.stringify({is_speaking:false}))
    const deadline=Date.now()+30000
    while(Date.now()<deadline){await pause(200);if(Date.now()-stoppedAt>4000&&Date.now()-lastAt>2000)break}
    if(error)throw new Error(error)
    const text=finals.join(''),reference=normal(sample.text),actual=normal(text)
    const wordRef=sample.text.toLowerCase().match(/[a-z]+/g)??[],wordActual=text.toLowerCase().match(/[a-z]+/g)??[]
    const result={...sample,final:text,lastPartial:partial,audioSeconds:data.length/32000,firstTextMs:firstAt?firstAt-start:null,finalAfterAudioMs:messages.filter(item=>item.is_final).at(-1)?.at-stoppedAt,normalizedCharacterErrorRate:distance([...reference],[...actual])/Math.max(1,[...reference].length),...(sample.language==='en'?{wordErrorRate:distance(wordRef,wordActual)/Math.max(1,wordRef.length)}:{}),terms:sample.terms.map(term=>({term,recognized:actual.includes(normal(term))})),runtime:messages.find(item=>item.runtime_revision)?.runtime_revision}
    await writeFile(path.join(artifacts,`${sample.id}-messages.json`),JSON.stringify(messages,null,2))
    return result
  }finally{ws.close()}
}
try{
  await mkdir(artifacts,{recursive:true})
  await writeFile(path.join(profile,'interview-state.json'),JSON.stringify({documents:[],sessions:[],settings:{captureProtection:false,asr:{mode:'demo',localAutoStart:false}}}))
  app=await electron.launch({executablePath:process.env.E2E_EXECUTABLE||createRequire(import.meta.url)('electron'),args:process.env.E2E_EXECUTABLE?[`--user-data-dir=${profile}`]:[root],cwd:root,env:{...process.env,INTERVIEW_COPILOT_USER_DATA:profile},timeout:60000})
  const page=await app.firstWindow();await page.getByTestId('window-chrome').waitFor()
  console.log('Starting installed CPU speech runtime for local-only mixed-language test')
  const status=await page.evaluate(input=>window.interviewApi.localAsr.start(input),{endpoint,device:'cpu',autoRestart:false})
  if(status.state!=='running')throw new Error(status.message)
  const samples=JSON.parse(await readFile(path.join(artifacts,'samples.json'),'utf8'))
  for(const sample of samples){console.log('Transcribing',sample.id);report.samples.push(await transcribe(sample));await writeFile(path.join(artifacts,'result.json'),JSON.stringify(report,null,2))}
  report.pipelinePassed=true
}catch(error){report.error=error.stack;throw error}
finally{if(app){const page=await app.firstWindow();await page.evaluate(()=>window.interviewApi.localAsr.stop()).catch(()=>{});await app.close().catch(()=>{})}await writeFile(path.join(artifacts,'result.json'),JSON.stringify(report,null,2));await rm(profile,{recursive:true,force:true})}
console.log(JSON.stringify(report,null,2))
