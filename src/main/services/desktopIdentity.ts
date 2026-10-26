import { app, dialog, shell } from 'electron'
import { cp, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit'
import { DurableJsonStore } from './durableJsonStore'
import { DEFAULT_DESKTOP_IDENTITY, validateDesktopIdentity } from '../../shared/desktopIdentity'
import type { DesktopIdentityOptions, DesktopIdentityStatus } from '../../shared/desktopIdentity'
import windowsIdentity from '../../../build/windows-identity.json'
let busy = false, message = '', createdExecutable: string | undefined
function repo(): DurableJsonStore<DesktopIdentityOptions> { return new DurableJsonStore({ filePath: path.join(app.getPath('userData'), 'desktop-identity-options.json'), backupDirectory: path.join(app.getPath('userData'), 'desktop-identity-backups'), backupPrefix: 'desktop-identity', normalize: (raw) => ({ value: validateDesktopIdentity(raw as DesktopIdentityOptions), schemaVersion: 1, sourceVersion: 1, migrated: false }), serialize: JSON.stringify }) }
export async function desktopIdentityStatus(): Promise<DesktopIdentityStatus> {
  const options = (await repo().load())?.value ?? { ...DEFAULT_DESKTOP_IDENTITY }
  return { currentExecutable: app.getPath('exe'), currentName: app.getName(), options, canCreate: app.isPackaged && process.arch === 'x64', busy, message: message || (app.isPackaged ? '设置用于生成新的64位应用副本。保存并重启后生效，当前程序不会被改写。' : '开发模式可以编辑选项；请使用正式64位文件夹便携版生成副本。'), createdExecutable }
}
export async function saveDesktopIdentity(options: DesktopIdentityOptions): Promise<DesktopIdentityStatus> { await repo().save(validateDesktopIdentity(options)); message = '选项已保存。生成应用副本并重启后，Windows显示名称与图标才会改变。'; return desktopIdentityStatus() }
export async function pickDesktopIcon(): Promise<string | undefined> { const result = await dialog.showOpenDialog({ title: '选择自定义程序ICO', filters: [{ name: 'Windows图标', extensions: ['ico'] }], properties: ['openFile'] }); return result.canceled ? undefined : result.filePaths[0] }
export function isChildPath(parent: string, child: string): boolean { const relative = path.relative(path.resolve(parent), path.resolve(child)); return !relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)) }
export function assertX64Executable(bytes: Buffer): void { if (bytes.length < 64 || bytes.toString('ascii', 0, 2) !== 'MZ') throw new Error('应用文件不是有效Windows EXE。'); const offset = bytes.readUInt32LE(0x3c); if (offset + 6 > bytes.length || bytes.toString('ascii', offset, offset + 4) !== 'PE\0\0' || bytes.readUInt16LE(offset + 4) !== 0x8664) throw new Error('只能生成真正的64位应用副本，不使用32位启动器。') }
export async function editDesktopExecutable(executable: string, iconPath: string, options: DesktopIdentityOptions): Promise<void> {
  const bytes = await readFile(executable); assertX64Executable(bytes)
  const exe = NtExecutable.from(bytes), resources = NtExecutableResource.from(exe), existing = Resource.VersionInfo.fromEntries(resources.entries)
  const version = existing[0] ?? Resource.VersionInfo.createEmpty(), languages = version.getAllLanguagesForStringValues(), language = languages[0] ?? { lang: 1033, codepage: 1200 }
  version.setStringValues(language, { FileDescription: options.displayName, ProductName: options.displayName, InternalName: options.executableName.replace(/\.exe$/iu, ''), OriginalFilename: options.executableName, CompanyName: windowsIdentity.companyName, LegalCopyright: windowsIdentity.copyright })
  version.outputToResourceEntries(resources.entries)
  const icon = Data.IconFile.from(await readFile(iconPath)); if (!icon.icons.length) throw new Error('ICO没有有效图像，原应用未改变。')
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, language.lang, icon.icons.map((entry) => entry.data))
  resources.outputResource(exe); await writeFile(executable, Buffer.from(exe.generate()))
}
async function refreshManifest(resources: string): Promise<void> {
  const fs = createRequire(import.meta.url)('original-fs') as typeof import('node:fs')
  const file = path.join(resources, 'sparkcue-resources.json'), manifest = JSON.parse(await readFile(file, 'utf8')) as { version: number; files: Array<{ path: string; bytes: number; sha256: string }> }
  for (const row of manifest.files) { if (!isChildPath(resources, path.join(resources, row.path))) throw new Error('资源清单路径无效。'); const bytes = await fs.promises.readFile(path.join(resources, row.path)); row.bytes = bytes.length; row.sha256 = createHash('sha256').update(bytes).digest('hex') }
  await writeFile(file, JSON.stringify(manifest, null, 2))
}
async function copyRuntimeTree(source: string, destination: string): Promise<void> {
  // Electron's patched fs treats app.asar as a virtual directory. Copy the
  // actual archive bytes with original-fs, preserving native resource hashes.
  const fs = createRequire(import.meta.url)('original-fs') as typeof import('node:fs')
  const info = await fs.promises.lstat(source)
  if (info.isSymbolicLink()) throw new Error(`应用资源含符号链接，未复制外部文件：${source}`)
  if (info.isDirectory()) { await fs.promises.mkdir(destination); for (const entry of await fs.promises.readdir(source)) await copyRuntimeTree(path.join(source, entry), path.join(destination, entry)) }
  else await fs.promises.copyFile(source, destination, fs.constants.COPYFILE_EXCL)
}
export async function createDesktopIdentityCopy(options: DesktopIdentityOptions, destination?: string): Promise<DesktopIdentityStatus> {
  if (busy) throw new Error('正在生成副本，请等待完成。')
  if (!app.isPackaged || process.arch !== 'x64') throw new Error('请在正式64位文件夹便携版中生成副本。')
  const valid = validateDesktopIdentity(options), sourceExe = app.getPath('exe'), source = path.dirname(sourceExe)
  if (valid.iconPath && !path.isAbsolute(valid.iconPath)) throw new Error('请选择完整路径的ICO文件。')
  await repo().save(valid)
  if (!destination) { const result = await dialog.showOpenDialog({ title: '选择新应用副本的保存位置', properties: ['openDirectory', 'createDirectory'] }); if (result.canceled) return desktopIdentityStatus(); destination = result.filePaths[0] }
  if (!path.isAbsolute(destination) || isChildPath(source, destination) || isChildPath(app.getPath('userData'), destination)) throw new Error('请选择当前应用目录和用户数据目录以外的位置，避免把副本复制进自身。')
  const finalDirectory = path.join(destination, `${valid.executableName.replace(/\.exe$/iu, '')}-${app.getVersion()}`)
  if (await stat(finalDirectory).then(() => true, () => false)) throw new Error('目标副本目录已存在。请选择其他位置；现有文件未覆盖。')
  const staging = path.join(destination, `.sparkcue-copy-${randomUUID()}`)
  busy = true; message = '正在复制64位运行文件和应用资源…'
  try {
    await mkdir(staging, { recursive: false })
    const files = new Set(['chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll', 'dxcompiler.dll', 'dxil.dll', 'ffmpeg.dll', 'icudtl.dat', 'LICENSE.electron.txt', 'LICENSES.chromium.html', 'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'version', 'vk_swiftshader_icd.json', 'vk_swiftshader.dll', 'vulkan-1.dll'])
    for (const entry of await readdir(source, { withFileTypes: true })) {
      if (entry.name === path.basename(sourceExe)) await cp(sourceExe, path.join(staging, valid.executableName), { errorOnExist: true, force: false })
      else if ((entry.isDirectory() && ['resources', 'locales', 'swiftshader'].includes(entry.name)) || (entry.isFile() && files.has(entry.name))) await copyRuntimeTree(path.join(source, entry.name), path.join(staging, entry.name))
    }
    message = '正在写入自定义名称与图标，并校验64位文件…'
    const iconPath = valid.iconPath ?? path.join(source, 'resources/assets/windows-generic.ico')
    await editDesktopExecutable(path.join(staging, valid.executableName), iconPath, valid)
    await cp(iconPath, path.join(staging, 'resources/assets/windows-application.ico'), { force: true })
    await refreshManifest(path.join(staging, 'resources'))
    await writeFile(path.join(staging, 'desktop-identity.json'), JSON.stringify({ executableName: valid.executableName, displayName: valid.displayName }, null, 2))
    assertX64Executable(await readFile(path.join(staging, valid.executableName)))
    await rename(staging, finalDirectory)
    createdExecutable = path.join(finalDirectory, valid.executableName); message = '64位应用副本已生成。保存并重启后使用新名称与图标；资料、密钥和离线模型沿用原目录。'
    return { ...await desktopIdentityStatus(), busy: false }
  } catch (error) { message = `副本生成失败，原程序未修改。临时文件保留在 ${staging}。${error instanceof Error ? error.message : String(error)}`; throw new Error(message) }
  finally { busy = false }
}
export function restartDesktopIdentityCopy(): void { if (!createdExecutable || busy) throw new Error('请先成功生成应用副本。'); app.relaunch({ execPath: createdExecutable, args: [] }); app.quit() }
export function showDesktopIdentityCopy(): void { if (createdExecutable) shell.showItemInFolder(createdExecutable) }
