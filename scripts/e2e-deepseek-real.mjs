import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packagedExecutable = process.env.E2E_EXECUTABLE?.trim()
const electronExecutable = packagedExecutable || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const useSourceProfile = process.env.SPARKCUE_REAL_PROFILE_IN_PLACE === '1'
const temporaryProfile = useSourceProfile ? undefined : await mkdtemp(path.join(tmpdir(), 'sparkcue-deepseek-real-'))
const testProfile = temporaryProfile || sourceProfile
const artifactDir = path.join(projectDir, 'work')
const copiedFiles = ['interview-state.json', 'prompt-workspace.json', 'provider-secrets.json']
const originalState = useSourceProfile ? await readFile(path.join(sourceProfile, 'interview-state.json')) : undefined
const originalWorkspace = useSourceProfile ? await readFile(path.join(sourceProfile, 'prompt-workspace.json')) : undefined
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

try {
  await mkdir(artifactDir, { recursive: true })
  if (!useSourceProfile) {
    for (const file of copiedFiles) await copyFile(path.join(sourceProfile, file), path.join(testProfile, file))
  }

  const initialState = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  const workspace = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
  const version = workspace.versions.find((item) => item.id === scheme?.activeVersionId && item.schemeId === scheme?.id)
  assert(version?.snapshot?.model?.providerId === 'deepseek', '当前已发布 Prompt 方案不是 DeepSeek，已停止真实调用')

  application = await electron.launch({
    executablePath: electronExecutable,
    args: packagedExecutable ? [`--user-data-dir=${testProfile}`] : [projectDir],
    cwd: projectDir,
    env: {
      ...process.env,
      APPDATA: testProfile,
      LOCALAPPDATA: testProfile,
      INTERVIEW_COPILOT_USER_DATA: testProfile,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    },
    timeout: packagedExecutable ? 90_000 : 45_000
  })

  const page = await application.firstWindow()
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900))
  await page.getByTestId('window-chrome').getByText('SparkCue', { exact: true }).waitFor({ timeout: 20_000 })
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByRole('button', { name: '高级模式' }).click()
  await page.getByRole('button', { name: 'Prompt 测试' }).click()
  await page.getByText('安全沙盒', { exact: true }).waitFor({ timeout: 10_000 })

  const modelLabel = `${version.snapshot.model.providerId} · ${version.snapshot.model.model}`
  assert(await page.getByText(modelLabel, { exact: true }).isVisible(), `Prompt 测试没有使用已发布 DeepSeek 模型：${modelLabel}`)
  await page.getByLabel('Prompt 测试问题').fill('请用三点说明在面试中如何推动跨团队项目落地，每点不超过二十字。')
  await page.getByLabel('Prompt 测试目标岗位').fill('AI 产品经理')
  await page.getByLabel('Prompt 测试资料约束').selectOption('6')
  await page.getByLabel('Prompt 测试回答种类').selectOption('brief')

  const startedAt = Date.now()
  await page.getByRole('button', { name: '生成测试回答' }).click()
  await page.waitForFunction(() => {
    const result = document.querySelector('.prompt-test-result')
    return (result?.querySelector('pre')?.textContent?.trim().length ?? 0) > 0 || result?.classList.contains('error')
  }, undefined, { timeout: 90_000 })
  const earlyResult = page.locator('.prompt-test-result')
  const earlyError = await earlyResult.locator('.prompt-test-error').textContent().catch(() => '')
  assert(!(await earlyResult.evaluate((element) => element.classList.contains('error'))), `DeepSeek 真实测试失败：${earlyError || '模型返回错误'}`)
  const firstTextMs = Date.now() - startedAt
  await page.waitForFunction(() => document.querySelector('.prompt-test-result')?.classList.contains('done') || document.querySelector('.prompt-test-result')?.classList.contains('error'), undefined, { timeout: 120_000 })
  const totalMs = Date.now() - startedAt
  const result = page.locator('.prompt-test-result')
  const error = await result.locator('.prompt-test-error').textContent().catch(() => '')
  assert(!(await result.evaluate((element) => element.classList.contains('error'))), `DeepSeek 真实测试失败：${error || '模型返回错误'}`)
  const answer = (await result.locator('pre').textContent())?.trim() ?? ''
  assert(answer.length >= 20, `DeepSeek 真实回答过短：${answer.length} 字符`)

  await page.getByRole('button', { name: '查看本次 AI 请求' }).click()
  await page.locator('.prompt-test-trace').getByRole('button', { name: '脱敏原始请求' }).click()
  const rawRequest = await page.locator('.prompt-test-trace .prompt-trace-raw pre').textContent()
  assert(rawRequest?.includes(version.snapshot.model.model), '真实请求快照缺少 DeepSeek 模型名称')
  assert(!/api[_-]?key|authorization|password|bearer\s+/iu.test(rawRequest ?? ''), '真实请求快照包含敏感认证字段')
  await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, 'e2e-deepseek-real.png') })

  const finalState = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  assert(finalState.sessions.length === initialState.sessions.length, 'DeepSeek Prompt 测试污染了正式面试记录')
  process.stdout.write(JSON.stringify({
    passed: true,
    provider: 'DeepSeek',
    model: version.snapshot.model.model,
    firstTextMs,
    totalMs,
    answerCharacters: answer.length,
    checked: ['加密密钥隔离副本', '已发布方案', '真实流式回答', '脱敏请求快照', '不写入正式面试记录']
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  if (useSourceProfile) {
    if (originalState) await writeFile(path.join(sourceProfile, 'interview-state.json'), originalState)
    if (originalWorkspace) await writeFile(path.join(sourceProfile, 'prompt-workspace.json'), originalWorkspace)
  } else if (temporaryProfile) {
    await rm(temporaryProfile, { recursive: true, force: true })
  }
}
