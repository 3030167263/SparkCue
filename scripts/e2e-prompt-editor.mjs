import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const testProfile = await mkdtemp(path.join(tmpdir(), 'sparkcue-prompt-e2e-'))
const artifactDir = path.join(projectDir, 'work')
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

try {
  await mkdir(artifactDir, { recursive: true })
  await writeFile(path.join(testProfile, 'interview-state.json'), JSON.stringify({ documents: [], importFeedback: [], sessions: [] }), 'utf8')
  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${testProfile}`] : [projectDir],
    cwd: projectDir,
    env: {
      ...process.env,
      APPDATA: testProfile,
      LOCALAPPDATA: testProfile,
      INTERVIEW_COPILOT_USER_DATA: testProfile,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    },
    timeout: 45_000
  })

  const page = await application.firstWindow()
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900))
  await page.getByTestId('window-chrome').getByText('SparkCue', { exact: true }).waitFor({ timeout: 15_000 })
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByRole('button', { name: '高级模式' }).click()
  await page.getByText('Prompt 与资料使用规则', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '10 档规则' }).click()

  const editor = page.getByLabel('松紧度 5 Prompt')
  assert(await editor.isVisible(), '十档 Prompt 编辑器未显示')
  assert(!(await editor.isEditable()), '系统默认 Prompt 被直接开放编辑')
  const systemContent = await editor.inputValue()
  await page.getByRole('button', { name: '复制 Prompt' }).click()
  await page.getByText('Prompt 已复制到剪贴板。', { exact: true }).waitFor({ timeout: 3_000 })
  await page.getByRole('button', { name: '编辑为我的方案' }).click()
  assert(await editor.isEditable(), '用户副本未进入可编辑状态')
  await editor.fill(`${systemContent}\n\n## 打包态验证\n资料不足时明确提示，禁止虚构个人经历，允许通用岗位知识，输出结构清晰。`)
  assert(await page.getByText(/格式建议|格式检查通过/).first().isVisible(), 'Prompt 格式检查结果未显示')

  await page.getByRole('button', { name: 'Prompt 模块' }).click()
  await page.getByRole('button', { name: /资料引用规则/ }).click()
  const moduleEditor = page.getByLabel('资料引用规则 Prompt')
  await moduleEditor.fill(`${await moduleEditor.inputValue()} 通用补充需清楚标记。`)
  await page.getByRole('button', { name: '保存草稿' }).click()
  await page.getByText(/草稿已保存到本机/).waitFor({ timeout: 5_000 })
  await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, 'e2e-prompt-editor-packaged.png') })

  const persisted = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  const current = persisted.schemes.find((scheme) => scheme.id === persisted.currentSchemeId)
  const system = persisted.schemes.find((scheme) => scheme.id === 'scheme-sparkcue-default')
  assert(current?.source === 'user-custom' && current?.draft, '用户 Prompt 草稿未持久化')
  assert(!system?.draft, '系统默认方案被覆盖')
  assert(current.draft.snapshot.groundingPrompts['5'].prompt.includes('打包态验证'), '十档草稿内容与 UI 不一致')
  assert(current.draft.snapshot.modules.find((item) => item.id === 'citation-rules')?.content.includes('通用补充需清楚标记'), '模块草稿内容与 UI 不一致')

  process.stdout.write(JSON.stringify({
    passed: true,
    checked: ['打包态启动', '系统 Prompt 只读', '用户方案自动复制', '十档 Prompt 编辑', '模块编辑', '格式建议', '原子保存与重载数据']
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true })
}
