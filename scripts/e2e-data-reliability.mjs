import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const testProfile = await mkdtemp(path.join(tmpdir(), 'sparkcue-data-e2e-'))
const artifactDir = path.join(projectDir, 'work', 'p0', 'phase-1')
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function launch() {
  return electron.launch({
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
}

try {
  await mkdir(artifactDir, { recursive: true })
  application = await launch()
  let page = await application.firstWindow()
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: /数据与隐私/ }).click()
  await page.getByTestId('data-privacy-settings').waitFor({ timeout: 5_000 })
  assert(await page.getByTestId('privacy-disclosure').isVisible(), '默认隐私说明未显示')
  await page.getByRole('tab', { name: '数据健康', exact: true }).click()
  await page.getByText('本地数据状态正常', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('tab', { name: '备份与恢复', exact: true }).click()
  assert(await page.getByText('导出完整备份', { exact: true }).isVisible(), '完整备份入口未显示')
  await page.getByRole('tab', { name: '清除数据', exact: true }).click()
  assert(await page.getByText('删除本地业务数据', { exact: true }).isVisible(), '删除范围入口未显示')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  assert(!overflow, '1366×768 数据与隐私页面出现横向溢出')
  await page.getByRole('tab', { name: '备份与恢复', exact: true }).click()
  await page.getByTestId('data-privacy-settings').screenshot({ path: path.join(artifactDir, 'data-privacy-1366x768.png') })

  await page.evaluate(async () => {
    const first = await window.interviewApi.state.load()
    first.settings.customInstructions = 'phase-one-backup'
    await window.interviewApi.state.save(first)
    const second = await window.interviewApi.state.load()
    second.settings.customInstructions = 'phase-one-latest'
    await window.interviewApi.state.save(second)
  })
  await application.close()
  application = undefined

  const statePath = path.join(testProfile, 'interview-state.json')
  await writeFile(statePath, '{broken-after-complete-saves', 'utf8')

  application = await launch()
  page = await application.firstWindow()
  await page.getByTestId('boot-recovery-card').waitFor({ timeout: 15_000 })
  assert((await readFile(statePath, 'utf8')) === '{broken-after-complete-saves', '损坏原文件被启动流程覆盖')
  assert(await page.getByText('原文件不会被空状态覆盖。', { exact: false }).isVisible(), '恢复原因说明不清楚')
  const restoreButton = page.getByRole('button', { name: '恢复最近备份' })
  await restoreButton.waitFor({ state: 'visible' })
  assert(await restoreButton.isEnabled(), '已有滚动备份但恢复按钮不可用')
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(artifactDir, 'boot-recovery.png') })
  await restoreButton.click()
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  const restored = JSON.parse(await readFile(statePath, 'utf8'))
  assert(restored.schemaVersion === 10, '恢复后的状态未升级到当前 Schema V10')
  assert(restored.settings.customInstructions === 'phase-one-backup', '未恢复最近一份完整备份')
  assert((await readFile(path.join(testProfile, 'provider-secrets.json'), 'utf8').catch(() => '{}')) === '{}', '恢复流程意外写入密钥文件')

  process.stdout.write(JSON.stringify({
    passed: true,
    checked: [
      '数据与隐私入口与用途说明',
      '1366×768 无横向溢出',
      '当前 Schema V10 持久化',
      '串行保存产生滚动备份',
      '损坏 JSON 启动时停止覆盖',
      '启动恢复界面',
      '最近完整状态恢复',
      '密钥文件不参与恢复'
    ]
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true })
}
