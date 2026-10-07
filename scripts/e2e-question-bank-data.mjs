import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-bank-data-e2e-'))
const artifacts = path.join(projectDir, 'work', 'p0', 'phase-4D-data', String(Date.now()))
const exportPath = path.join(profile, 'full-backup.json')
const bankPath = path.join(profile, 'question-bank.json')
let application
const assert = (value, message) => { if (!value) throw new Error(message) }
try {
  await mkdir(artifacts, { recursive: true })
  const now = Date.now()
  const bank = { schemaVersion: 1, entries: [{ id: 'synthetic-bank-one', text: '请说明一次真实服务经历中的个人贡献。', questionType: 'behavioral', direction: '本人行动', dimensionLabels: ['本人行动'], scope: 'general', company: '', role: '', origins: [{ kind: 'manual', company: '', role: '' }], favorite: true, createdAt: now, updatedAt: now }], batches: [], updatedAt: now }
  await writeFile(bankPath, JSON.stringify(bank), 'utf8')
  application = await electron.launch({ executablePath: require('electron'), args: [projectDir], cwd: projectDir, env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 45_000 })
  const page = await application.firstWindow()
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: /数据与隐私/ }).click()
  await page.getByRole('tab', { name: '备份与恢复', exact: true }).click()
  assert(await page.getByText('共享题库', { exact: false }).count() > 0, '备份范围未说明共享题库')
  await application.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
  }, exportPath)
  await page.getByRole('button', { name: '选择保存位置', exact: true }).click()
  await page.getByText('完整本地备份已导出。', { exact: true }).waitFor({ timeout: 10_000 })
  const archive = JSON.parse(await readFile(exportPath, 'utf8'))
  assert(archive.questionBank.entries[0].favorite === true, '收藏未进入完整备份')
  assert(archive.manifest.counts.questionBankEntries === 1, '题库清单不一致')
  await page.getByTestId('data-privacy-settings').screenshot({ path: path.join(artifacts, 'backup-1366x768.png') })
  assert(!await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), '备份页面横向溢出')
  await page.getByRole('tab', { name: '清除数据', exact: true }).click()
  assert(await page.getByText('共享题库（含收藏、来源与出题缓存）', { exact: false }).count() > 0, '删除范围遗漏题库和缓存说明')
  await page.getByRole('tab', { name: '备份与恢复', exact: true }).click()
  // Backend lifecycle through actual preload/IPC. All records are synthetic and
  // isolated; never delete/replace the user's real data or engine directory.
  await page.evaluate(() => window.interviewApi.secrets.set('mock', 'synthetic-secret-preserved-only'))
  const deletion = await page.evaluate(() => window.interviewApi.data.deleteAll())
  assert(deletion.ok, '业务删除失败')
  assert(JSON.parse(await readFile(bankPath, 'utf8')).entries.length === 0, '删除业务数据遗漏题库')
  assert(await page.evaluate(() => window.interviewApi.secrets.has('mock')), '删除题库误删密钥')
  const imported = await page.evaluate(() => window.interviewApi.data.importBackup())
  assert(imported.ok, '完整备份恢复失败')
  assert(JSON.parse(await readFile(bankPath, 'utf8')).entries[0].favorite, '恢复遗漏题库收藏')
  const legacy = structuredClone(archive)
  delete legacy.questionBank; delete legacy.manifest.questionBankSchemaVersion
  delete legacy.manifest.counts.questionBankEntries; delete legacy.manifest.counts.questionGenerationBatches
  await writeFile(exportPath, JSON.stringify(legacy), 'utf8')
  const oldImport = await page.evaluate(() => window.interviewApi.data.importBackup())
  assert(oldImport.ok && oldImport.message.includes('题库保持不变'), '旧备份没有明确说明保留题库')
  assert(JSON.parse(await readFile(bankPath, 'utf8')).entries.length === 1, '旧备份静默清空新题库')
  const current = await page.evaluate(() => window.interviewApi.state.load())
  const malformed = structuredClone(archive); malformed.questionBank.entries[0].text = ''
  await writeFile(exportPath, JSON.stringify(malformed), 'utf8')
  const invalid = await page.evaluate(() => window.interviewApi.data.importBackup().then(() => false, () => true))
  assert(invalid, '损坏题库备份被采用')
  assert(JSON.stringify(await page.evaluate(() => window.interviewApi.state.load())) === JSON.stringify(current), '损坏题库备份改变了主状态')
  const checks = ['真实备份及删除UI说明/1366×768无横向溢出', '题目/收藏/来源进入完整备份', '实际IPC删除清空题库并保留独立密钥', '完整恢复题库', '旧备份保留题库并明确说明', '损坏题库备份不改变主状态']
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ passed: true, checks, screenshots: await readdir(artifacts) }, null, 2), 'utf8')
  process.stdout.write(JSON.stringify({ passed: true, artifacts, checks }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  if (path.dirname(profile) !== path.resolve(tmpdir()) || !path.basename(profile).startsWith('sparkcue-bank-data-e2e-')) throw new Error('拒绝清理范围外路径')
  await rm(profile, { recursive: true, force: true })
}
