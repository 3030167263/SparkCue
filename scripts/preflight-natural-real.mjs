import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtemp, copyFile, readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const source = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR || path.join(process.env.APPDATA, 'interview-copilot-mvp'))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-natural-preflight-'))
const artifacts = path.join(root, 'work/0.5.8/real')
const hash = (data) => createHash('sha256').update(data).digest('hex')
const report = { readable: false, cloudRequests: 0, sourceProfileUnmodified: false, testProfile: profile }
let application
try {
  const secretFile = path.join(source, 'provider-secrets.json')
  const before = await readFile(secretFile)
  await copyFile(secretFile, path.join(profile, 'provider-secrets.json'))
  await copyFile(path.join(source, 'Local State'), path.join(profile, 'Local State')).catch(() => {})
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { activeProviderId: 'mock', asr: { mode: 'demo', localAutoStart: false } }, documents: [], sessions: [] }))
  application = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45000 })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20000 })
  report.readable = await page.evaluate(() => window.interviewApi.secrets.has('deepseek'))
  report.sourceProfileUnmodified = hash(before) === hash(await readFile(secretFile))
  if (!report.readable) report.issue = '密钥文件存在，但隔离副本无法解密。未调用云端模型。'
} catch (error) { report.issue = error.code === 'ENOENT' ? '没有找到当前用户目录中的密钥文件。' : `预检查未完成：${error.name || 'Error'}` }
finally { if (application) await application.close().catch(() => {}); await mkdir(artifacts, { recursive: true }); await writeFile(path.join(artifacts, 'preflight.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)) }
