const { createHash } = require('node:crypto')
const { readFile, readdir, writeFile } = require('node:fs/promises')
const path = require('node:path')
const manifestName = 'sparkcue-resources.json'
async function filesAt(root, directory = '') {
  const result = []
  for (const item of await readdir(path.join(root, directory), { withFileTypes: true })) {
    const relative = path.posix.join(directory, item.name)
    if (relative === manifestName) continue
    if (item.isDirectory()) result.push(...await filesAt(root, relative))
    else if (item.isFile()) result.push(relative)
  }
  return result.sort()
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
async function writeResourceManifest(root) {
  const files = []
  for (const name of await filesAt(root)) { const bytes = await readFile(path.join(root, name)); files.push({ path: name, bytes: bytes.length, sha256: sha(bytes) }) }
  for (const required of ['app.asar', 'scripts/funasr-server.py', 'scripts/start-local-asr.ps1', 'scripts/funasr-requirements.txt', 'scripts/prepare-ocr.ps1', 'scripts/ocr-worker.py', 'scripts/ocr-requirements.txt', 'assets/sparkcue.png', 'assets/windows-application.ico']) {
    if (!files.some(file => file.path === required)) throw new Error(`缺少发布资源：${required}`)
  }
  const manifest = { version: 1, files }
  await writeFile(path.join(root, manifestName), JSON.stringify(manifest, null, 2))
  return manifest
}
async function verifyResourceManifest(root, expectedRoot = root) {
  const expectedBytes = await readFile(path.join(expectedRoot, manifestName))
  if (!(await readFile(path.join(root, manifestName))).equals(expectedBytes)) throw new Error('便携包的资源清单与展开包不同')
  const manifest = JSON.parse(expectedBytes)
  for (const file of manifest.files) {
    if (file.path.includes('..') || path.isAbsolute(file.path)) throw new Error('资源清单包含非法路径')
    const bytes = await readFile(path.join(root, file.path))
    if (bytes.length !== file.bytes || sha(bytes) !== file.sha256) throw new Error(`资源不完整：${file.path}`)
  }
  return manifest
}
module.exports = { writeResourceManifest, verifyResourceManifest }
