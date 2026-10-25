import { spawn } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { extractFile } from '@electron/asar'
import path from 'node:path'
const root=path.resolve(import.meta.dirname,'..'),base=process.env.SPARKCUE_FINAL_CHECKS_DIR||path.join(root,'work/0.5.17/final-checks')
const executable=path.join(root,'dist/win-unpacked/windows.software.exe')
const archive=path.join(root,'dist/win-unpacked/resources/app.asar')
for (const relative of ['out/main/index.js','out/preload/index.cjs','out/renderer/index.html']) {
 if (!(await readFile(path.join(root,relative))).equals(extractFile(archive,path.normalize(relative)))) throw new Error('当前 Windows 包与最新构建不同。请先重新打包，再做最终验收。')
}

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const packageSha256=hash(await readFile(path.join(root,'dist/win-unpacked/resources/app.asar')))
// Finish any failed offline case before starting the next acceptance stage.
const regressionDir=process.env.SPARKCUE_REGRESSION_DIR||path.join(root,'work/0.5.17/two-theme-release-regression')
let regression=JSON.parse(await readFile(path.join(regressionDir,'result.json'),'utf8'))
try {
 const progress=JSON.parse(await readFile(path.join(regressionDir,'rerun-progress.json'),'utf8'))
 if(progress.packageSha256===packageSha256)regression=progress
} catch(error) { if(error.code!=='ENOENT')throw error }
if(!regression.complete||regression.packageSha256!==packageSha256)throw Error('完整回归尚未结束，或回归包与当前包不同')
for(const prior of regression.results.filter(item=>item.exitCode!==0||item.timedOut)){
 const dir=path.join(regressionDir,'reruns',prior.id);await mkdir(dir,{recursive:true})
 console.log(`RERUN ${prior.id}`)
 const started=Date.now();let stdout='',stderr=''
 const child=spawn(process.execPath,[path.join(root,'scripts',prior.script),...prior.flags],{cwd:root,windowsHide:true,env:{...process.env,E2E_EXECUTABLE:executable,SPARKCUE_E2E_ARTIFACT_DIR:dir,SPARKCUE_REAL_PROVIDER:''},stdio:['ignore','pipe','pipe']})
 child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data)
 const exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)})
 await writeFile(path.join(dir,'stdout.log'),stdout);await writeFile(path.join(dir,'stderr.log'),stderr)
 if(exitCode!==0)throw Error(`完整回归仍未通过：${prior.id}`)
 const replacement={...prior,exitCode:0,timedOut:false,durationMs:Date.now()-started,scriptSha256:hash(await readFile(path.join(root,'scripts',prior.script))),priorResult:prior,rerunArtifacts:dir}
 regression.results=regression.results.map(item=>item.id===prior.id?replacement:item)
 await writeFile(path.join(regressionDir,'rerun-progress.json'),JSON.stringify(regression,null,2))
}
regression.passed=regression.results.every(item=>item.exitCode===0&&!item.timedOut)
regression.acceptedAt=new Date().toISOString()
await writeFile(path.join(regressionDir,'accepted-result.json'),JSON.stringify(regression,null,2))
if(!regression.passed)throw Error('完整回归未通过，停止后续验收')
const checks=[['brand','e2e-0517-brand'],['dialog','e2e-0517-dialog'],['navigation','e2e-0517-navigation'],['output-budget','e2e-0517-output-budget'],['themes','e2e-ui-themes'],['layout','e2e-0517-layout'],['document-heading','e2e-0517-document-heading'],['portable','e2e-0517-portable-resources']]
const results=[]
await mkdir(base,{recursive:true})
let previousChecks
try { previousChecks=JSON.parse(await readFile(path.join(base,'result.json'),'utf8')) } catch(error) { if(error.code!=='ENOENT')throw error }
for(const [id,script] of checks){
 const previous=previousChecks?.packageSha256===packageSha256?previousChecks.results.find(item=>item.id===id):undefined
 if(previous?.exitCode===0&&previous.scriptSha256===hash(await readFile(path.join(root,'scripts',script+'.mjs')))){
  results.push(previous);console.log(`KEEP PASS ${id}`);continue
 }
 const artifacts=path.join(base,id);await mkdir(artifacts,{recursive:true})
 console.log(`START ${id}`)
 const start=Date.now();let stdout='',stderr=''
 const child=spawn(process.execPath,[path.join(root,'scripts',script+'.mjs')],{cwd:root,windowsHide:true,env:{...process.env,E2E_EXECUTABLE:executable,SPARKCUE_E2E_ARTIFACT_DIR:artifacts,SPARKCUE_EVALUATION_LEDGER:path.join(root,'work/0.5.17/real-budget/calls.jsonl'),SPARKCUE_REAL_PROVIDER:''},stdio:['ignore','pipe','pipe']})
 child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data)
 const exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)})
 await writeFile(path.join(artifacts,'stdout.log'),stdout);await writeFile(path.join(artifacts,'stderr.log'),stderr)
 results.push({id,script,scriptSha256:hash(await readFile(path.join(root,'scripts',script+'.mjs'))),exitCode,durationMs:Date.now()-start})
 if(hash(await readFile(path.join(root,'dist/win-unpacked/resources/app.asar')))!==packageSha256)throw Error('验收期间应用负载改变')
 await writeFile(path.join(base,'result.json'),JSON.stringify({complete:results.length===checks.length,passed:results.length===checks.length&&results.every(item=>item.exitCode===0),packageSha256,paidCalls:0,results},null,2))
 console.log(`${exitCode===0?'PASS':'FAIL'} ${id}`)
 if(exitCode!==0)throw Error(`当前验收步骤未通过：${id}，停止后续步骤`)
}
await writeFile(path.join(base,'result.json'),JSON.stringify({complete:results.length===checks.length,passed:results.length===checks.length&&results.every(item=>item.exitCode===0),packageSha256,paidCalls:0,results},null,2))
if(results.some(item=>item.exitCode!==0))process.exitCode=1
