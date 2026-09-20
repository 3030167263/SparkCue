import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packagedExecutable = process.env.E2E_EXECUTABLE?.trim()
const electronExecutable = packagedExecutable || require('electron')
const testProfile = await mkdtemp(path.join(tmpdir(), 'sparkcue-prompt-schemes-'))
const artifactDir = path.join(projectDir, 'work')
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

try {
  await mkdir(artifactDir, { recursive: true })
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
    timeout: packagedExecutable ? 90_000 : 30_000
  })
  const page = await application.firstWindow()
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900))
  await page.getByTestId('window-chrome').getByText('SparkCue', { exact: true }).waitFor({ timeout: 15_000 })
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByRole('button', { name: '高级模式' }).click()
  await page.getByRole('button', { name: '方案概览' }).waitFor({ timeout: 5_000 })

  assert(await page.getByText('已应用到实时面试', { exact: true }).isVisible(), '系统默认方案未显示为已应用')
  const schemeSurface = await page.locator('.prompt-scheme-list-item').first().evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, transition: style.transitionDuration, radius: style.borderRadius }
  })
  assert(schemeSurface.background !== 'rgb(255, 255, 255)', `方案卡片不应使用不透明白底：${JSON.stringify(schemeSurface)}`)
  assert(schemeSurface.transition !== '0s' && schemeSurface.radius === '11px', `方案卡片动效或圆角未遵循统一规范：${JSON.stringify(schemeSurface)}`)

  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByLabel('AI 方案名称').fill('E2E 产品方案')
  await page.getByRole('dialog', { name: '新建 AI 方案' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('新方案已创建并应用。', { exact: true }).waitFor({ timeout: 5_000 })

  await page.getByLabel('方案模型提供商').selectOption('deepseek')
  assert(await page.getByText('已应用到实时面试', { exact: true }).isVisible(), '未发布 DeepSeek 草稿不应改变正式 Mock 版本的运行状态')
  await page.getByRole('button', { name: '保存草稿', exact: true }).click()
  await page.getByText(/草稿已保存到本机/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '版本历史' }).click()
  await page.getByRole('button', { name: '发布新版本', exact: true }).click()
  await page.getByLabel('版本修改备注').fill('验证发布后才启用 DeepSeek 配置')
  await page.getByRole('dialog', { name: '发布新版本' }).getByRole('button', { name: '发布新版本', exact: true }).click()
  await page.getByText(/已发布 E2E 产品方案 V2/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '方案概览' }).click()
  await page.getByText(/DeepSeek 尚未配置 API Key/).waitFor({ timeout: 3_000 })
  assert(await page.getByRole('button', { name: '应用到实时面试', exact: true }).isDisabled(), '缺少密钥时不应允许静默应用方案')
  await page.getByLabel('方案模型提供商').selectOption('mock')
  await page.getByLabel('方案默认资料约束').selectOption('7')
  await page.getByLabel('方案默认回答长度').selectOption('brief')
  await page.getByLabel('方案温度').fill('0.55')
  await page.getByLabel('方案最大输出 Token').fill('1300')
  await page.getByRole('button', { name: '保存草稿', exact: true }).click()
  await page.getByText(/草稿已保存到本机/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '版本历史' }).click()
  await page.getByRole('button', { name: '发布新版本', exact: true }).click()
  await page.getByLabel('版本修改备注').fill('切回 Mock 并发布正式回答配置')
  await page.getByRole('dialog', { name: '发布新版本' }).getByRole('button', { name: '发布新版本', exact: true }).click()
  await page.getByText(/已发布 E2E 产品方案 V3/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '方案概览' }).click()
  await page.getByRole('button', { name: '应用到实时面试', exact: true }).click()
  await page.getByText('AI 方案已应用到实时面试。', { exact: true }).waitFor({ timeout: 5_000 })

  const state = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  assert(state.settings.activeProviderId === 'mock' && state.settings.groundingLevel === 7 && state.settings.answerLength === 'brief', '方案默认配置未同步到实时面试状态')
  assert(state.providers.find((provider) => provider.id === 'mock')?.temperature === 0.55, '温度未同步到模型配置')
  assert(state.providers.find((provider) => provider.id === 'mock')?.maxOutputTokens === 1300, '最大 Token 未同步到模型配置')

  await page.getByRole('button', { name: '重命名', exact: true }).click()
  await page.getByLabel('AI 方案名称').fill('E2E 已重命名方案')
  await page.getByRole('dialog', { name: '重命名方案' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('方案名称已保存；历史版本名称不会被改写。', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '复制当前', exact: true }).click()
  await page.getByLabel('AI 方案名称').fill('E2E 方案副本')
  await page.getByRole('dialog', { name: '复制当前方案' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('当前方案已复制并应用。', { exact: true }).waitFor({ timeout: 5_000 })
  await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, 'e2e-prompt-scheme-manager.png') })
  await page.getByRole('button', { name: '删除方案', exact: true }).click()
  await page.getByRole('dialog', { name: '删除方案' }).getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByText('自定义方案已删除；如果删除的是当前方案，已安全切回 SparkCue 默认方案。', { exact: true }).waitFor({ timeout: 5_000 })

  const workspace = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  assert(workspace.schemes.some((item) => item.name === 'E2E 已重命名方案'), '重命名后的源方案未保留')
  assert(!workspace.schemes.some((item) => item.name === 'E2E 方案副本'), '复制方案未被删除')
  assert(!JSON.stringify(workspace).match(/api[_-]?key|authorization|password|secret/iu), 'Prompt 工作区包含敏感密钥字段')
  console.log(JSON.stringify({ passed: true, checked: ['方案新建', '方案复制', '方案重命名', '方案删除', '未发布草稿隔离', '发布后不可用模型阻断', '模型与实时配置联动', 'API Key 隔离', '统一卡片与交互动效'] }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true }).catch(() => undefined)
}
