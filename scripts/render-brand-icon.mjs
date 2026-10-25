import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
const root=path.resolve(import.meta.dirname,'..')
const mark=await readFile(path.join(root,'src/renderer/src/assets/sparkcue-mark.svg'),'utf8')
const temporary=await mkdtemp(path.join(tmpdir(),'sparkcue-icon-'))
await writeFile(path.join(temporary,'package.json'),JSON.stringify({main:'main.cjs'}))
await writeFile(path.join(temporary,'main.cjs'),'const {app,BrowserWindow}=require("electron");app.setPath("userData",__dirname);app.whenReady().then(()=>{global.brandWindow=new BrowserWindow({show:false,frame:false,transparent:true,backgroundColor:"#00000000",webPreferences:{backgroundThrottling:false}});global.brandWindow.loadURL("about:blank")})')
const app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[temporary],cwd:root,timeout:45000})
try{
  const page=await app.firstWindow()
  const images=[]
  for(const size of [16,20,24,32,40,48,64,96,128,256,512]){
    const url=await page.evaluate(async({mark,size})=>{const image=new Image();image.src='data:image/svg+xml,'+encodeURIComponent(mark);await image.decode();const canvas=document.createElement('canvas');canvas.width=size;canvas.height=size;const context=canvas.getContext('2d');context.fillStyle='#fff';context.beginPath();context.roundRect(0,0,size,size,size*.22);context.fill();context.drawImage(image,size*.09,size*.09,size*.82,size*.82);return canvas.toDataURL('image/png')},{mark,size})
    const bytes=Buffer.from(url.split(',')[1],'base64')
    if(size===512)await writeFile(path.join(root,'assets/sparkcue.png'),bytes)
    else images.push({size,bytes})
  }
  const header=Buffer.alloc(6+16*images.length);header.writeUInt16LE(1,2);header.writeUInt16LE(images.length,4)
  let offset=header.length
  for(const [index,{size,bytes}]of images.entries()){const i=6+index*16;header[i]=size===256?0:size;header[i+1]=size===256?0:size;header.writeUInt16LE(1,i+4);header.writeUInt16LE(32,i+6);header.writeUInt32LE(bytes.length,i+8);header.writeUInt32LE(offset,i+12);offset+=bytes.length}
  const ico=Buffer.concat([header,...images.map(image=>image.bytes)])
  await writeFile(path.join(root,'build/windows-application.ico'),ico)
  await writeFile(path.join(root,'build/sparkcue.ico'),ico)
  console.log('Rendered monochrome SparkCue PNG and 10-resolution Windows ICO from the canonical SVG.')
}finally{await app.close();await rm(temporary,{recursive:true,force:true})}
