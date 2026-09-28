import { _electron as electron } from 'playwright-core'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-provider-errors-'))
let application

function assert(condition, message) { if (!condition) throw new Error(message) }

try {
  const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = source.providers.find((item) => item.id === 'deepseek')
  assert(provider, '找不到 DeepSeek 提供商配置')
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ documents: [], importFeedback: [], sessions: [], providers: [provider], settings: { activeProviderId: 'deepseek' } }), 'utf8')
  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  const missing = await page.evaluate((input) => window.interviewApi.llm.test(input), provider)
  assert(missing.ok === false && missing.message.includes('API Key'), `缺少密钥时没有明确提示：${missing.message}`)
  await page.evaluate(() => window.interviewApi.secrets.set('deepseek', 'sk-intentionally-invalid-for-acceptance'))
  const invalid = await page.evaluate((input) => window.interviewApi.llm.test(input), provider)
  assert(invalid.ok === false && /401|认证|密钥|invalid|Unauthorized/iu.test(invalid.message), `无效密钥没有明确认证错误：${invalid.message}`)
  const saved = await page.evaluate(() => window.interviewApi.state.load())
  assert(saved.sessions.length === 0, '连接失败错误写入了完成会话')
  process.stdout.write(JSON.stringify({ passed: true, missingKeyExplained: true, invalidKeyRejected: true, invalidKeyStatus: /401/u.test(invalid.message) ? 401 : 'authentication-error', userProfileUnmodified: true }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
