import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
const require=createRequire(import.meta.url), {NtExecutable,NtExecutableResource,Resource}=require('resedit')
const root=path.resolve(import.meta.dirname,'..'),identity=JSON.parse(await readFile(path.join(root,'build/windows-identity.json'),'utf8'))
const icon=await readFile(path.join(root,identity.icon)),image=icon.subarray(icon.readUInt32LE(18),icon.readUInt32LE(18)+icon.readUInt32LE(14))
const sha=data=>createHash('sha256').update(data).digest('hex'),results=[]
for(const relative of ['dist/win-unpacked/'+identity.originalFilename,'dist/'+identity.originalFilename]) {
 const data=await readFile(path.join(root,relative)),resource=NtExecutableResource.from(NtExecutable.from(data,{ignoreCert:true}))
 const versions=Resource.VersionInfo.fromEntries(resource.entries)
 assert(versions.length)
 const info=versions[0], language=info.getAllLanguagesForStringValues()[0], values=info.getStringValues(language)
 for(const [key,field] of Object.entries({FileDescription:'fileDescription',ProductName:'productName',InternalName:'internalName',OriginalFilename:'originalFilename',CompanyName:'companyName'})) assert.equal(values[key],identity[field],`${relative}: ${key}`)
 assert(resource.entries.some(entry=>entry.type===3&&sha(Buffer.from(entry.bin))===sha(image)),`${relative}: configured ICO image was not embedded`)
 results.push({file:relative,bytes:data.length,sha256:sha(data),metadata:values,configuredIconMatched:true})
}
await mkdir(path.join(root,'work/0.5.13'),{recursive:true})
await writeFile(path.join(root,'work/0.5.13/identity.json'),JSON.stringify({passed:true,results},null,2))
console.log(JSON.stringify({passed:true,results},null,2))
