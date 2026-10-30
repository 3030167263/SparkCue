import JSZip from 'jszip'
import unzipper from 'unzipper'
import { createReadStream, createWriteStream } from 'node:fs'
import { readFile, writeFile, mkdir, readdir, mkdtemp, access } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
const r2=process.argv.includes('--r2')
const r3=process.argv.includes('--r3')
const r4=process.argv.includes('--r4')
const r5=process.argv.includes('--r5')
const r6=process.argv.includes('--r6')
const r7=process.argv.includes('--r7')
assert.ok([r2,r3,r4,r5,r6,r7].filter(Boolean).length<=1,'Choose one candidate revision')
const root=path.resolve(import.meta.dirname,'..'), source=path.join(root,r7?'dist/r7-candidate/win-unpacked':'dist/win-unpacked'), destination=path.resolve(root, r7 ? '../../outputs/0.5.21-口述与任务结构修复-候选版-r7-20261031' : r6 ? '../../outputs/0.5.21-来源与连续口述修复-候选版-r6-20261030' : r5 ? '../../outputs/0.5.21-实色极简与来源修复-候选版-r5-20261030' : r4 ? '../../outputs/0.5.21-回答范围修复-候选版-r4-20261029' : r3 ? '../../outputs/0.5.21-口述结构修复-候选版-r3-20261029' : r2 ? '../../outputs/0.5.21-口述与回答规则-候选版-r2-20261029' : '../../outputs/0.5.21-口述与回答规则-候选版-20261029')
const qaDirectory=path.join(root, r7 ? 'docs/qa/0.5.21/r7' : r6 ? 'docs/qa/0.5.21/r6' : r5 ? 'docs/qa/0.5.21/r5' : r4 ? 'docs/qa/0.5.21/r4' : r3 ? 'docs/qa/0.5.21/r3' : r2 ? 'docs/qa/0.5.21/r2' : 'docs/qa/0.5.21')
const report=JSON.parse(await readFile(path.join(qaDirectory,'acceptance.json'),'utf8'))
assert.equal(report.desktop.passed,true);assert.equal(report.accepted,false)
const hash=data=>createHash('sha256').update(data).digest('hex')
assert.equal(hash(await readFile(path.join(source,'resources/app.asar'))),report.actualAsarSha256)
if(r7) assert.equal(hash(await readFile(path.join(source,'windows.software.exe'))), report.exeSha256)
await mkdir(destination,{recursive:true})
const folderName=r7?'SparkCue-0.5.21-r7-x64':r6?'SparkCue-0.5.21-r6-x64':r5?'SparkCue-0.5.21-r5-x64':r4?'SparkCue-0.5.21-r4-x64':r3?'SparkCue-0.5.21-r3-x64':r2?'SparkCue-0.5.21-r2-x64':'SparkCue-0.5.21-x64', zipFile=path.join(destination,r7?'SparkCue-Windows-x64-0.5.21-r7-候选版.zip':r6?'SparkCue-Windows-x64-0.5.21-r6-候选版.zip':r5?'SparkCue-Windows-x64-0.5.21-r5-候选版.zip':r4?'SparkCue-Windows-x64-0.5.21-r4-候选版.zip':r3?'SparkCue-Windows-x64-0.5.21-r3-候选版.zip':r2?'SparkCue-Windows-x64-0.5.21-r2-候选版.zip':'SparkCue-Windows-x64-0.5.21-候选版.zip'), archive=new JSZip(), manifest=[]
if(r7){try{await access(zipFile);throw new Error('R7候选ZIP已存在；保留原件，不覆盖。')}catch(error){if(error.code!=='ENOENT')throw error}}
async function add(directory, relative=''){
 for(const entry of await readdir(directory,{withFileTypes:true})){
  const name=path.posix.join(relative,entry.name), file=path.join(directory,entry.name)
  if(entry.isDirectory()) await add(file,name)
  else if(entry.isFile()){
   assert.ok(!/provider-secrets|interview-state|Local State|\.env$/iu.test(name))
   const bytes=await readFile(file);manifest.push({path:name,bytes:bytes.length,sha256:hash(bytes)})
   archive.file(`${folderName}/${name}`,createReadStream(file))
  }
 }
}
await add(source)
const structuralRevision=r6?'r6':r5?'r5':r4?'r4':'r3'
const delivery=r7?[
 ['docs/0.5.21-r7-usage.md','使用说明.md'],['docs/0.5.21-r7-verification.md','验收报告.md'],['docs/0.5.21-r7-review.md','代码Review与剩余问题.md'],['docs/0.5.21-r7-local-progress.md','四个修复区块.md'],['docs/qa/0.5.21/r7/acceptance.json','本地验收记录.json'],
 ['docs/0.5.21-r6-holdout40-review.md','R6真实40例结果.md'],['docs/0.5.21-r6-holdout40-causes.md','R6失败原因.md'],['docs/qa/0.5.21/r6-holdout40/acceptance.json','R6真实验收记录.json'],['docs/qa/0.5.21/r6-holdout40/calls.jsonl','R6真实调用账本.jsonl']
]:(r3||r4||r5||r6)?[
 [`docs/0.5.21-${structuralRevision}-usage.md`,'使用说明.md'],[`docs/0.5.21-${structuralRevision}-verification.md`,'验收报告.md'],[`docs/0.5.21-${structuralRevision}-structural-progress.md`,'结构修复与剩余问题.md'],[`docs/qa/0.5.21/${structuralRevision}/acceptance.json`,'本地验收记录.json'],
 ['docs/0.5.21-final40-acceptance.md','R2历史验收报告.md'],['docs/0.5.21-final40-cases.md','R2固定40例记录.md'],['docs/0.5.21-final40-root-causes.md','R2根因分析.md'],['docs/qa/0.5.21/r2/acceptance.json','R2请求记录.json'],['docs/qa/0.5.21/r2/calls.jsonl','R2调用账本.jsonl'],
 ...(r6 ? [['docs/0.5.21-r5-holdout40-review.md','R5真实40例结果.md'],['docs/qa/0.5.21/r5-holdout40/acceptance.json','R5真实验收记录.json'],['docs/qa/0.5.21/r5-holdout40/calls.jsonl','R5真实调用账本.jsonl']] : [])
]:[[r2?'docs/0.5.21-r2-usage.md':'docs/0.5.21-usage.md','使用说明.md'],[r2?'docs/0.5.21-final40-acceptance.md':'docs/0.5.21-acceptance.md','验收报告.md'],['docs/0.5.21-design.md','四项问题处理方案.md'],[r2?'docs/qa/0.5.21/r2/acceptance.json':'docs/qa/0.5.21/acceptance.json','逐例验收记录.json'], ...(r2?[['docs/0.5.21-r2-followup.md','R2补充验收说明.md'],['docs/0.5.21-final40-cases.md','固定40例逐例记录.md'],['docs/0.5.21-final40-root-causes.md','代码Review与根治方案.md'],['docs/qa/0.5.21/r2/calls.jsonl','调用账本.jsonl']]:[])]
const deliveredNames=new Map(delivery.map(([file,name])=>[path.resolve(root,file),name])), deliveredManifest=[]
for(const [file,name]of delivery){
 let bytes=await readFile(path.join(root,file))
 if((r2||r3||r4||r5||r6||r7)&&file.endsWith('.md')) bytes=Buffer.from(bytes.toString('utf8').replace(/\]\(([^)]+)\)/gu,(match,target)=>{
  const delivered=deliveredNames.get(path.resolve(root,path.dirname(file),target));return delivered?`](${delivered})`:match
 }))
 deliveredManifest.push({name,sha256:hash(bytes)})
 archive.file(`${folderName}/${name}`,bytes);await writeFile(path.join(destination,name),bytes)
}
await pipeline(archive.generateNodeStream({streamFiles:true,compression:'DEFLATE',compressionOptions:{level:6}}),createWriteStream(zipFile))
const extracted=await mkdtemp(path.join(tmpdir(),'sparkcue-0521-zip-')), zip=await unzipper.Open.file(zipFile)
assert.ok(zip.files.every(entry=>!entry.path.includes('..')&&!path.isAbsolute(entry.path)))
await zip.extract({path:extracted})
const application=path.join(extracted,folderName)
for(const item of manifest) assert.equal(hash(await readFile(path.join(application,item.path))),item.sha256)
for(const item of deliveredManifest) assert.equal(hash(await readFile(path.join(application,item.name))),item.sha256)
const executable=path.join(application,'windows.software.exe'), bytes=await readFile(executable)
assert.equal(bytes.readUInt16LE(bytes.readUInt32LE(0x3c)+4),0x8664)
const profile=await mkdtemp(path.join(tmpdir(),'sparkcue-0521-zip-profile-'))
await writeFile(path.join(profile,'window-privacy.json'),JSON.stringify({shortcut:'Control+Alt+Shift+F24'}))
await writeFile(path.join(profile,'interview-state.json'),JSON.stringify({settings:{captureProtection:false,asr:{mode:'demo',localAutoStart:false}},sessions:[],documents:[]}))
const app=await electron.launch({executablePath:executable,args:[],cwd:r7?application:root,env:{...process.env,INTERVIEW_COPILOT_USER_DATA:profile,APPDATA:profile,LOCALAPPDATA:profile,SPARKCUE_0520_QA_LEDGER:'',SPARKCUE_0519_QA_LEDGER:'',SPARKCUE_EVALUATION_LEDGER:''},timeout:60000})
let runtime
try{
 const page=await app.firstWindow();await page.getByTestId('window-chrome').waitFor()
 const deadline=Date.now()+10000
 do {
  runtime=await app.evaluate(({app,BrowserWindow})=>({version:app.getVersion(),arch:process.arch,name:app.getName(),visible:BrowserWindow.getAllWindows()[0].isVisible(),title:BrowserWindow.getAllWindows()[0].getTitle()}))
  if(!runtime.visible) await new Promise(resolve=>setTimeout(resolve,100))
 }while(!runtime.visible&&Date.now()<deadline)
 assert.equal(runtime.version,'0.5.21');assert.equal(runtime.arch,'x64');assert.equal(runtime.visible,true);assert.match(runtime.title,/SparkCue/u)
 if(r7){const picture=await app.evaluate(async({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];win.show();win.webContents.invalidate();await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');return(await win.webContents.capturePage()).toDataURL()});await writeFile(path.join(qaDirectory,'portable-startup.png'),Buffer.from(picture.split(',')[1],'base64'))}
}finally{await app.close()}
const result={status:report.status,zip:zipFile,zipSha256:hash(await readFile(zipFile)),exeSha256:hash(bytes),asarSha256:report.actualAsarSha256,runtime,verifiedFiles:manifest.length,verifiedDocuments:deliveredManifest,paidCalls:0,extracted,profile}
await writeFile(path.join(qaDirectory,'package.json'),JSON.stringify(result,null,2))
await writeFile(path.join(destination,'文件校验与启动记录.json'),JSON.stringify(result,null,2))
await writeFile(path.join(destination,'SHA256.txt'),`${result.zipSha256}  ${path.basename(zipFile)}\n${result.exeSha256}  ${folderName}/windows.software.exe\n${result.asarSha256}  ${folderName}/resources/app.asar\n`)
console.log(JSON.stringify(result))
