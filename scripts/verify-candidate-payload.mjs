import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const projectDir = path.resolve(import.meta.dirname, '..')
const { extractFile } = createRequire(import.meta.url)('@electron/asar')
const archive = path.join(projectDir, 'dist', 'win-unpacked', 'resources', 'app.asar')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex').toUpperCase()
const compared = []
async function compareDirectory(relative) {
  for (const entry of await readdir(path.join(projectDir, relative), { withFileTypes: true })) {
    const name = `${relative}/${entry.name}`
    if (entry.isDirectory()) await compareDirectory(name)
    else if (entry.isFile()) {
      const source = await readFile(path.join(projectDir, name))
      const bundled = extractFile(archive, path.normalize(name))
      if (!source.equals(bundled)) throw new Error(`Packaged payload differs from current build: ${name}`)
      compared.push({ path: name, bytes: source.length, sha256: digest(source) })
    }
  }
}
await compareDirectory('out')
const sourcePackage = JSON.parse(await readFile(path.join(projectDir, 'package.json'), 'utf8'))
const packagedPackage = JSON.parse(extractFile(archive, 'package.json').toString('utf8'))
if (packagedPackage.version !== sourcePackage.version || packagedPackage.name !== sourcePackage.name || packagedPackage.main !== sourcePackage.main) {
  throw new Error('Packaged app version, identity or entry point differs from source')
}
const result = { passed: true, generatedAt: new Date().toISOString(), archive, archiveSha256: digest(await readFile(archive)),
  version: packagedPackage.version, appId: sourcePackage.build.appId, compared,
  scope: 'Byte equality of build payload only; not a business, signature or physical ASR acceptance claim.' }
const target = path.join(projectDir, 'work', 'p0', 'final', 'candidate-payload-source.json')
await mkdir(path.dirname(target), { recursive: true })
await writeFile(target, JSON.stringify(result, null, 2), 'utf8')
process.stdout.write(JSON.stringify(result, null, 2))
