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
// Optional copied EXE and delivery report: verify the delivered files, not merely dist.
const [candidateArgument, reportArgument] = process.argv.slice(2)
if (Boolean(candidateArgument) !== Boolean(reportArgument)) throw new Error('Provide both candidate EXE and delivery report paths')
if (candidateArgument) {
  const executable = path.resolve(candidateArgument)
  const reportPath = path.resolve(reportArgument)
  const original = await readFile(path.join(projectDir, 'dist', `SparkCue ${packagedPackage.version}.exe`))
  const copy = await readFile(executable)
  if (!original.equals(copy)) throw new Error('Delivered EXE differs from current portable build')
  const hash = digest(copy)
  const hashFile = await readFile(`${executable}.sha256`, 'utf8')
  const match = hashFile.trim().match(/^([A-Fa-f0-9]{64})[ \t]+(.+)$/)
  if (!match || match[1].toUpperCase() !== hash || match[2] !== path.basename(executable)) throw new Error('Delivery hash file differs from EXE hash or filename')
  const report = await readFile(reportPath, 'utf8')
  if (!report.includes(hash) || !report.includes(path.basename(executable)) || !report.includes(packagedPackage.version)) throw new Error('Delivery report does not identify this EXE, version and hash')
  result.delivery = { executable, reportPath, bytes: copy.length, sha256: hash, hashFile: `${executable}.sha256`, copiedBuildMatches: true,
    scope: 'Delivered file, hash-file and report identity only; no commercial signature or business gate granted.' }
}
const target = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.join(path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR), 'candidate-payload-source.json') : path.join(projectDir, 'work', 'p0', 'final', 'candidate-payload-source.json')
await mkdir(path.dirname(target), { recursive: true })
await writeFile(target, JSON.stringify(result, null, 2), 'utf8')
process.stdout.write(JSON.stringify(result, null, 2))
