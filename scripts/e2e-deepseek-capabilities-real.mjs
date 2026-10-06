import { _electron as electron } from 'playwright-core'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-deepseek-capabilities-'))
let application

function assert(condition, message) { if (!condition) throw new Error(message) }

try {
  for (const file of ['provider-secrets.json', 'Local State']) {
    await copyFile(path.join(sourceProfile, file), path.join(profile, file))
  }
  const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = source.providers.find((item) => item.id === 'deepseek')
  assert(provider, '未找到 DeepSeek 提供商配置')
  const resume = '# 项目经历\n我负责客户服务智能体项目，访谈 26 名一线客服，拆解 42 个高频意图，协调研发与设计上线，问答准确率从 70% 提升到 85%。'
  const jd = '# 岗位描述\n公司：星云智研\n岗位：AI 产品经理\n岗位要求：能够访谈用户、拆解需求、跨团队推动 AI 产品落地，并核验效果。'
  const documents = [
    { id: 'resume-real', rootId: 'resume-real', version: 1, shortId: 'CV-REAL', contentHash: 'resume-real-hash', name: '真实链路验收简历.md', type: 'resume', content: resume, createdAt: 1_800_000_000_000 },
    { id: 'jd-real', rootId: 'jd-real', version: 1, shortId: 'JD-REAL', contentHash: 'jd-real-hash', name: '真实链路验收JD.md', type: 'job-description', content: jd, createdAt: 1_800_000_001_000, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: jd } } }
  ]
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents,
    importFeedback: [],
    sessions: [],
    providers: [{
      id: provider.id, name: provider.name, kind: provider.kind, endpoint: provider.endpoint,
      model: provider.model, enabled: true, temperature: provider.temperature,
      maxOutputTokens: provider.maxOutputTokens
    }],
    settings: { activeProviderId: 'deepseek' }
  }), 'utf8')

  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  assert(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), '隔离配置中的 DeepSeek 密钥无法解密')
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.locator('.projects-page .primary-button, .project-list-panel .icon-button').first().click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('星云智研')
  await wizard.locator('.project-form-grid input').nth(1).fill('AI 产品经理')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-form-grid input').nth(0).fill('一面')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'CV-REAL' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'JD-REAL' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByText('必需资料齐全且可读').waitFor()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })

  await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
  const workbench = page.getByTestId('capability-cards-workbench')
  const startedAt = Date.now()
  await workbench.getByLabel('使用 AI 补充识别').check()
  await workbench.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await workbench.getByText(/张候选卡片/).waitFor({ timeout: 300_000 })
  const status = (await workbench.locator('.capability-message').textContent()) ?? ''
  assert(status.includes('模型结构化提取'), `DeepSeek 能力卡片验证未完成：${status}`)
  const persisted = JSON.parse(await readFile(path.join(profile, 'interview-state.json'), 'utf8'))
  assert(persisted.capabilityCards.some((card) => card.extractionSource === 'model-assisted'), '未保存模型辅助的能力卡片候选')
  assert(!persisted.capabilityCards.some((card) => card.confirmedRoles?.some((fact) => !resume.includes(fact.source?.quote ?? ''))), '能力卡片出现无法定位到固定简历的角色')
  process.stdout.write(JSON.stringify({
    passed: true,
    provider: 'DeepSeek',
    model: provider.model,
    cardCount: persisted.capabilityCards.length,
    modelAssistedCount: persisted.capabilityCards.filter((card) => card.extractionSource === 'model-assisted').length,
    elapsedMs: Date.now() - startedAt,
    sourceProfileUnmodified: true
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
