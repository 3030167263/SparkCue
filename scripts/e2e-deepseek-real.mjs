import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packagedExecutable = process.env.E2E_EXECUTABLE?.trim()
const electronExecutable = packagedExecutable || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const testProfile = await mkdtemp(path.join(tmpdir(), 'sparkcue-deepseek-real-'))
const artifactDir = path.join(projectDir, 'work')
// Electron's Windows safeStorage decrypts using the profile's wrapped key in
// Local State. Copying ciphertext alone produces a false "missing key" result.
const copiedFiles = ['interview-state.json', 'prompt-workspace.json', 'provider-secrets.json', 'Local State']
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

try {
  await mkdir(artifactDir, { recursive: true })
  for (const file of copiedFiles) await copyFile(path.join(sourceProfile, file), path.join(testProfile, file))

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
  const secretAvailability = await application.evaluate(({ safeStorage }, profilePath) => {
    const available = safeStorage.isEncryptionAvailable()
    const fs = process.getBuiltinModule('fs')
    const pathModule = process.getBuiltinModule('path')
    let sourceDecryptable = false
    try {
      const encoded = JSON.parse(fs.readFileSync(pathModule.join(profilePath, 'provider-secrets.json'), 'utf8')).deepseek
      sourceDecryptable = Boolean(available && encoded && safeStorage.decryptString(Buffer.from(encoded, 'base64')))
    } catch {
      sourceDecryptable = false
    }
    return { available, sourceDecryptable }
  }, sourceProfile)
  const copiedDecryptable = await page.evaluate(() => window.interviewApi.secrets.has('deepseek'))
  assert(copiedDecryptable, `DeepSeek 密钥暂不可用：系统安全存储=${secretAvailability.available}，原目录可解密=${secretAvailability.sourceDecryptable}，测试副本可解密=${copiedDecryptable}`)
  await page.getByLabel('Prompt 测试问题').fill('请用三点说明在面试中如何推动跨团队项目落地，每点不超过二十字。')
  await page.getByLabel('Prompt 测试目标岗位').fill('AI 产品经理')
  await page.getByLabel('Prompt 测试资料约束').selectOption('6')
  await page.getByLabel('Prompt 测试回答种类').selectOption('brief')

  const startedAt = Date.now()
  await page.getByRole('button', { name: '生成测试回答' }).click({ force: true, noWaitAfter: true })
  const clickActionMs = Date.now() - startedAt
  await page.waitForFunction(() => {
    const result = document.querySelector('.prompt-test-result')
    return (result?.querySelector('pre')?.textContent?.trim().length ?? 0) > 0 || result?.classList.contains('error')
  }, undefined, { timeout: 90_000 })
  const earlyResult = page.locator('.prompt-test-result')
  const earlyError = await earlyResult.locator('.prompt-test-error').count()
    ? await earlyResult.locator('.prompt-test-error').textContent()
    : ''
  assert(!(await earlyResult.evaluate((element) => element.classList.contains('error'))), `DeepSeek 真实测试失败：${earlyError || '模型返回错误'}`)
  const uiFirstTextMs = Date.now() - startedAt
  await page.waitForFunction(() => document.querySelector('.prompt-test-result')?.classList.contains('done') || document.querySelector('.prompt-test-result')?.classList.contains('error'), undefined, { timeout: 120_000 })
  const uiTotalMs = Date.now() - startedAt
  const result = page.locator('.prompt-test-result')
  const error = await result.locator('.prompt-test-error').count()
    ? await result.locator('.prompt-test-error').textContent()
    : ''
  assert(!(await result.evaluate((element) => element.classList.contains('error'))), `DeepSeek 真实测试失败：${error || '模型返回错误'}`)
  const answer = (await result.locator('pre').textContent())?.trim() ?? ''
  assert(answer.length >= 20, `DeepSeek 真实回答过短：${answer.length} 字符`)

  await page.getByRole('button', { name: '查看本次 AI 请求' }).click()
  await page.locator('.prompt-test-trace').getByRole('button', { name: '阶段时延' }).click()
  assert(await page.locator('.prompt-test-trace').getByText('完整回答已返回', { exact: true }).isVisible(), 'DeepSeek 真实请求没有记录完成状态')
  const runtimeStages = await page.locator('.prompt-test-trace .runtime-latency-grid article.recorded').count()
  assert(runtimeStages >= 6, `DeepSeek 真实请求阶段时延不完整：${runtimeStages}`)
  const runtimeText = await page.locator('.prompt-test-trace .runtime-latency-view').textContent()
  assert(runtimeText?.includes('模型请求发出') && runtimeText.includes('首 Token') && runtimeText.includes('完整回答'), 'DeepSeek 真实请求缺少模型请求、首 Token 或完整回答阶段')
  const stageOffset = async (label) => {
    const card = page.locator('.prompt-test-trace .runtime-latency-grid article').filter({ has: page.getByText(label, { exact: true }) })
    const content = (await card.locator('strong').textContent())?.trim() ?? ''
    const parsed = /^\+(\d+) ms$/u.exec(content)
    assert(parsed, `真实请求未记录 ${label} 的毫秒值：${content}`)
    return Number(parsed[1])
  }
  const requestOffsetMs = await stageOffset('模型请求发出')
  const firstTokenOffsetMs = await stageOffset('首 Token')
  const fullAnswerOffsetMs = await stageOffset('完整回答')
  const requestToFirstTokenMs = firstTokenOffsetMs - requestOffsetMs
  const requestToFullAnswerMs = fullAnswerOffsetMs - requestOffsetMs
  assert(requestToFirstTokenMs >= 0 && requestToFullAnswerMs >= requestToFirstTokenMs, 'DeepSeek 真实时延记录顺序异常')
  const contextPreparationMs = await stageOffset('资料上下文就绪')
  await page.locator('.prompt-test-trace .runtime-latency-view').screenshot({ path: path.join(artifactDir, 'e2e-deepseek-real-latency.png') })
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
    requestToFirstTokenMs,
    requestToFullAnswerMs,
    contextPreparationMs,
    clickActionMs,
    uiFirstTextMs,
    uiTotalMs,
    answerCharacters: answer.length,
    checked: ['加密密钥隔离副本', '已发布方案', '真实流式回答', '请求到首 Token 与完整回答阶段时延', '脱敏请求快照', '不写入正式面试记录']
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true })
}
