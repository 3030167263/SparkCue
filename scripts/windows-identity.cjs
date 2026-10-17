const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const identity = JSON.parse(fs.readFileSync(path.join(root, 'build/windows-identity.json'), 'utf8'))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

function validate() {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,70}$/.test(identity.executableName) || identity.originalFilename !== `${identity.executableName}.exe`) throw new Error('Executable name and OriginalFilename must match; use a basename without paths.')
  for (const field of ['productName', 'fileDescription', 'internalName', 'companyName']) if (typeof identity[field] !== 'string' || !identity[field].trim()) throw new Error(`Missing identity: ${field}`)
  if (!/\.ico$/i.test(identity.icon) || path.isAbsolute(identity.icon) || path.resolve(root, identity.icon).startsWith(root + path.sep) === false) throw new Error('Use an ICO inside the project.')
}
function prepareIcon() {
  validate()
  const destination = path.join(root, identity.icon)
  if (identity.icon === 'build/windows-application.ico' && !fs.existsSync(destination)) execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-File', path.join(root, 'scripts/prepare-windows-icon.ps1'), '-OutputPath', destination], { windowsHide: true, stdio: 'pipe' })
  const data = fs.readFileSync(destination)
  if (data.readUInt16LE(0) !== 0 || data.readUInt16LE(2) !== 1 || data.readUInt16LE(4) < 1) throw new Error('Configured icon is not a valid ICO container.')
  return destination
}
async function edit(file) {
  const { editWindowsResources } = require('app-builder-lib/out/util/resEdit.js')
  await editWindowsResources({ file, iconPath: prepareIcon(), fileVersion: pkg.version, productVersion: pkg.version,
    versionStrings: { FileDescription: identity.fileDescription, ProductName: identity.productName, InternalName: identity.internalName, OriginalFilename: identity.originalFilename, CompanyName: identity.companyName, LegalCopyright: identity.copyright } })
}
module.exports = { identity, prepareIcon, edit }
if (require.main === module) { prepareIcon(); console.log(`Windows identity ready: ${identity.executableName}.exe / ${identity.productName}`) }
