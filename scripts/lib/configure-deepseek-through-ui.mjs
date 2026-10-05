import { waitForCondition } from './wait-for-condition.mjs'

export async function configureDeepSeekThroughUi(page, provider, schemeName = '真实完整流程验收方案', { refreshAfterConnection = false } = {}) {
  if (!await page.evaluate(() => window.interviewApi.secrets.has('deepseek'))) throw new Error('隔离目录的DeepSeek密钥不可解密；不回退Mock')
  await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
  await page.getByRole('tab', { name: '模型连接' }).click()
  // A wrapping select label includes all option text in its accessible name.
  await page.locator('label.field').filter({ has: page.getByText('当前提供商', { exact: true }) }).locator('select').selectOption('deepseek')
  await page.getByLabel('模型名称', { exact: true }).fill(provider.model)
  await page.getByLabel('API 地址', { exact: true }).fill(provider.endpoint)
  if (refreshAfterConnection) {
    // Frozen 0.5.5 returns bare defaults on the first empty-state load. Its
    // copied encrypted key becomes visible in provider metadata on the next
    // normal load. Wait for genuine UI persistence, then reload the renderer;
    // never inject hasApiKey or bypass the scheme availability check.
    await waitForCondition(async () => {
      const saved = (await page.evaluate(() => window.interviewApi.state.load())).providers.find((item) => item.id === 'deepseek')
      return saved?.hasApiKey === true && saved.model === provider.model && saved.endpoint === provider.endpoint
    }, { message: '旧版连接设置或可解密密钥状态没有完成正常保存' })
    await page.reload()
    await page.getByTestId('window-chrome').waitFor()
    await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
  }
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByRole('button', { name: '高级模式', exact: true }).click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByLabel('AI 方案名称').fill(schemeName)
  await page.getByRole('dialog', { name: '新建 AI 方案' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('新方案已创建并应用。', { exact: true }).waitFor()
  await page.getByLabel('方案模型提供商').selectOption('deepseek')
  await page.getByLabel('方案模型名称').fill(provider.model)
  await page.getByRole('button', { name: '保存草稿', exact: true }).click()
  await page.getByText(/草稿已保存到本机/).waitFor()
  await page.getByRole('button', { name: '版本历史', exact: true }).click()
  const publish = page.getByRole('button', { name: '发布新版本', exact: true })
  // This check is made in Version History, not Overview. When an existing
  // published DeepSeek scheme was copied unchanged, V1 is already immutable.
  if (await publish.count()) {
    await publish.click()
    await page.getByLabel('版本修改备注').fill('通过真实UI锁定DeepSeek，不使用未发布草稿')
    await page.getByRole('dialog', { name: '发布新版本' }).getByRole('button', { name: '发布新版本', exact: true }).click()
    await page.getByText(new RegExp(`已发布 ${schemeName} V`)).waitFor()
  }
  const workspace = await page.evaluate(() => window.interviewApi.prompts.load())
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
  const version = workspace.versions.find((item) => item.schemeId === scheme?.id && item.id === scheme.activeVersionId)
  if (version?.snapshot.model.providerId !== 'deepseek' || version.snapshot.model.model !== provider.model) throw new Error('已发布版本未锁定到真实DeepSeek配置')
  await page.getByRole('button', { name: '方案概览', exact: true }).click()
  await page.getByRole('button', { name: /^(?:应用到实时面试|重新应用当前方案)$/ }).click()
  await page.getByText('AI 方案已应用到实时面试。', { exact: true }).waitFor()
  const state = await page.evaluate(() => window.interviewApi.state.load())
  if (state.settings.activeProviderId !== 'deepseek') throw new Error('真实方案没有应用到运行配置')
  return { schemeId: scheme.id, versionId: version.id }
}
