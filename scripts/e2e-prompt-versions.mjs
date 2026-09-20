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
const testProfile = await mkdtemp(path.join(tmpdir(), 'sparkcue-prompt-versions-'))
const artifactDir = path.join(projectDir, 'work')
let application
let page

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function launch() {
  const app = await electron.launch({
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
  const page = await app.firstWindow()
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900))
  await page.getByTestId('window-chrome').getByText('SparkCue', { exact: true }).waitFor({ timeout: 15_000 })
  return { app, page }
}

async function openVersionHistory(page) {
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByRole('button', { name: '高级模式' }).click()
  await page.getByRole('button', { name: '版本历史' }).click()
  await page.getByText('不可变快照', { exact: false }).first().waitFor({ timeout: 5_000 })
}

try {
  await mkdir(artifactDir, { recursive: true })
  ;({ app: application, page } = await launch())
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByRole('button', { name: '高级模式' }).click()
  await page.getByRole('button', { name: '方案概览' }).waitFor({ timeout: 5_000 })

  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByLabel('AI 方案名称').fill('E2E 版本方案')
  await page.getByRole('dialog', { name: '新建 AI 方案' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('新方案已创建并应用。', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByLabel('方案默认资料约束').selectOption('8')
  await page.getByLabel('方案默认回答长度').selectOption('brief')
  await page.getByRole('button', { name: '保存草稿', exact: true }).click()
  await page.getByText(/草稿已保存到本机/).waitFor({ timeout: 5_000 })

  await page.getByRole('button', { name: '版本历史' }).click()
  assert(await page.getByText(/当前草稿有 2 项待发布变更/).isVisible(), '版本页没有显示草稿差异数量')
  await page.getByRole('button', { name: '发布新版本', exact: true }).click()
  await page.getByLabel('版本修改备注').fill('切换为 8 档并使用简短回答')
  await page.getByRole('dialog', { name: '发布新版本' }).getByRole('button', { name: '发布新版本', exact: true }).click()
  await page.getByText(/已发布 E2E 版本方案 V2/).waitFor({ timeout: 5_000 })
  assert(await page.getByText('相较 V1', { exact: true }).isVisible(), 'V2 没有展示与 V1 的模块级差异')

  const versionTheme = await page.locator('.prompt-version-overview').evaluate((element) => {
    const card = element.querySelector('.prompt-version-change-section')
    const row = element.querySelector('.prompt-version-change-list article')
    const style = card ? getComputedStyle(card) : null
    const rowStyle = row ? getComputedStyle(row) : null
    const rootStyle = getComputedStyle(element)
    return {
      background: style?.backgroundColor,
      blur: style?.backdropFilter,
      animation: rootStyle.animationName,
      transition: rowStyle?.transitionDuration
    }
  })
  assert(versionTheme.background !== 'rgb(255, 255, 255)' && versionTheme.blur?.includes('blur'), `版本卡片没有沿用半透明玻璃材质：${JSON.stringify(versionTheme)}`)
  assert(versionTheme.animation !== 'none' && versionTheme.transition !== '0s', `版本工作台缺少统一进入或悬停动效：${JSON.stringify(versionTheme)}`)
  await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, 'e2e-prompt-version-history.png') })

  await page.locator('.prompt-version-list button').filter({ hasText: 'V1' }).click()
  await page.getByRole('button', { name: '恢复到草稿', exact: true }).click()
  await page.getByRole('dialog', { name: '恢复到草稿' }).getByRole('button', { name: '恢复到草稿', exact: true }).click()
  await page.getByText(/所选版本已复制到当前草稿/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '保存草稿', exact: true }).click()
  await page.getByText(/草稿已保存到本机/).waitFor({ timeout: 5_000 })
  let workspace = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  let sourceScheme = workspace.schemes.find((item) => item.name === 'E2E 版本方案')
  const v1 = workspace.versions.find((item) => item.schemeId === sourceScheme.id && item.version === 1)
  assert(sourceScheme.draft?.baseVersionId === v1.id, '恢复版本没有以 V1 建立可持久化草稿')

  await page.getByRole('button', { name: '放弃草稿', exact: true }).click()
  await page.getByRole('dialog', { name: '放弃未发布草稿' }).getByRole('button', { name: '放弃草稿', exact: true }).click()
  await page.getByText(/未发布草稿已放弃/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '设为当前版本', exact: true }).click()
  await page.getByText(/V1 已设为当前方案版本/).waitFor({ timeout: 5_000 })

  await page.locator('.prompt-version-list button').filter({ hasText: 'V2' }).click()
  await page.getByRole('button', { name: '复制为新方案', exact: true }).click()
  await page.getByLabel('版本副本方案名称').fill('E2E V2 归档副本')
  await page.getByRole('dialog', { name: '复制历史版本' }).getByRole('button', { name: '创建并应用', exact: true }).click()
  await page.getByText(/所选版本已复制为新的可编辑方案/).waitFor({ timeout: 5_000 })
  await page.locator('.prompt-scheme-list-item > button').filter({ hasText: 'E2E 版本方案' }).click()
  await page.getByText(/已切换到“E2E 版本方案”/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '版本历史' }).click()
  await page.locator('.prompt-version-list button').filter({ hasText: 'V2' }).click()
  await page.getByRole('button', { name: '删除版本', exact: true }).click()
  await page.getByRole('dialog', { name: '删除历史版本' }).getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByText(/所选历史版本已删除/).waitFor({ timeout: 5_000 })

  workspace = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  sourceScheme = workspace.schemes.find((item) => item.name === 'E2E 版本方案')
  assert(workspace.versions.filter((item) => item.schemeId === sourceScheme.id).map((item) => item.version).join(',') === '1', '非当前 V2 没有被安全删除')
  assert(workspace.schemes.some((item) => item.name === 'E2E V2 归档副本'), '复制的 V2 独立方案没有保存')
  assert(!JSON.stringify(workspace).match(/api[_-]?key|authorization|password|secret/iu), '版本工作区包含敏感密钥字段')

  await application.close()
  application = undefined
  ;({ app: application, page } = await launch())
  await openVersionHistory(page)
  assert(await page.getByText('E2E 版本方案', { exact: true }).first().isVisible(), '重启后当前方案名称未恢复')
  assert(await page.getByRole('button', { name: /V1/ }).count() >= 1, '重启后 V1 历史版本未恢复')
  assert(await page.getByText('当前使用', { exact: true }).isVisible(), '重启后当前版本标识未恢复')

  console.log(JSON.stringify({
    passed: true,
    checked: ['发布递增版本', '模块级差异摘要', '恢复到草稿', '草稿持久化与放弃', '旧版本设为当前', '复制历史版本', '删除保护', '重启持久化', 'API Key 隔离', '统一玻璃材质与交互动效']
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true }).catch(() => undefined)
}
