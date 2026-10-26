import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packagedExecutable = process.env.E2E_EXECUTABLE?.trim()
const electronExecutable = packagedExecutable || require('electron')
const testProfile = await mkdtemp(path.join(tmpdir(), 'interview-copilot-documents-e2e-'))
const artifactDir = path.join(projectDir, 'work')
const resumeContent = '[第 1 页]\n个人信息\n姓名：测试候选人。我应聘产品岗位时，会重点说明自己负责实时语音面试辅助产品的设计、用户研究、系统协同和交付复盘，并持续跟踪候选人使用反馈。\n\n专业技能\n用户研究、数据分析、需求拆解与质量验收。\n\n[第 2 页]\n项目经历\n通过缓存与异步队列将回答准备时间降低，并负责跨团队上线验证、灰度观察和异常回滚预案。\n\n实习经历\n曾负责项目规划、需求拆解、数据分析、质量验收和复盘沉淀，能够清晰说明个人贡献、关键决策、量化结果与后续改进方向。补充负责业务目标拆解、版本节奏管理、核心指标监测、用户访谈整理和跨团队风险协调，相关经验均已在项目文档中留下可核对的交付记录。'
const scannedContent = '[第 1 页]\n项目作品集：负责语音识别与回答生成流程优化。\n\n[第 2 页]\n低清扫描页面需要人工复核。'
const jdContent = '公司信息\n示例科技公司\n\n岗位职责\n负责产品策略、需求分析和跨团队协作交付。\n\n任职要求\n具备产品设计、用户研究和数据分析能力。'
const photoJdContent = '[第 1 页]\n公司信息\n示例智面科技\n\n岗位名称\nAI 产品经理\n\n岗位职责\n负责本地 OCR 资料导入、产品策略与跨团队协作。\n\n任职要求\n具备用户研究、数据分析和项目交付能力。'
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

try {
  const resumeSourcePath = path.join(testProfile, '测试候选人-简历.txt')
  await writeFile(resumeSourcePath, '原始简历文件，用于验收原文件可用性。', 'utf8')
  const fixtureState = {
    documents: [
      {
        id: 'legacy-resume',
        name: '测试候选人-简历.pdf',
        type: 'resume',
        content: resumeContent,
        path: resumeSourcePath,
        createdAt: 1_725_000_000_000,
        extraction: { method: 'native', pageCount: 2, ocrPages: [], cachedPages: [], failedPages: [] }
      },
      {
        id: 'scanned-portfolio',
        name: '项目作品集-扫描件.pdf',
        type: 'portfolio',
        content: scannedContent,
        createdAt: 1_725_100_000_000,
        extraction: {
          method: 'mixed', pageCount: 3, ocrPages: [2], cachedPages: [], failedPages: [3], averageConfidence: 0.63,
          engine: 'PP-OCRv5-mobile'
        }
      },
      {
        id: 'legacy-jd',
        shortId: 'JD-TEST-0001',
        rootId: 'legacy-jd',
        version: 1,
        name: '示例科技公司-产品经理 JD.pdf',
        type: 'job-description',
        content: jdContent,
        createdAt: 1_725_200_000_000,
        metadata: { jobDescription: { companyName: '示例科技公司', jobTitle: '产品经理', jobRequirements: '具备产品设计、用户研究和数据分析能力。' } },
        extraction: { method: 'native', pageCount: 1, ocrPages: [], cachedPages: [], failedPages: [] }
      },
      {
        id: 'photo-jd-legacy-structure',
        shortId: 'JD-PHOTO-0001',
        rootId: 'photo-jd-legacy-structure',
        version: 1,
        name: '示例智面科技-AI 产品经理 JD.png',
        type: 'job-description',
        content: photoJdContent,
        createdAt: 1_725_210_000_000,
        // Simulates a record first classified as a generic file, then later labelled as JD.
        metadata: { structure: { schemaVersion: 2, generatedAt: 123, classifier: 'local-rules', blocks: [{ id: 'pending-0-0', kind: 'pending', title: '待确认内容', text: photoJdContent, sourceStart: 0, sourceEnd: photoJdContent.length, sourcePages: [1], confidence: 0.3, needsReview: true }] } },
        extraction: { method: 'ocr', pageCount: 1, ocrPages: [1], cachedPages: [], failedPages: [], averageConfidence: 0.92, engine: 'PP-OCRv5-mobile' }
      }
    ],
    importFeedback: [
      {
        id: 'feedback-warning',
        fileName: '项目作品集-扫描件.pdf',
        documentId: 'scanned-portfolio',
        status: 'warning',
        summary: '资料已保存并可被 AI 检索，建议先核对提取内容。',
        details: ['原生文字 + OCR · 3 页 · 62 个字符', '第 3 页没有识别到可用文字。'],
        createdAt: 1_725_100_000_000
      },
      {
        id: 'feedback-error',
        fileName: '无法读取的作品集.pdf',
        status: 'error',
        summary: '导入失败，AI 不会读取这份资料。',
        details: ['文件受密码保护，请先解除保护后重新导入。'],
        createdAt: 1_725_090_000_000
      }
    ],
    sessions: []
  }
  await writeFile(path.join(testProfile, 'interview-state.json'), JSON.stringify(fixtureState), 'utf8')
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
  await page.getByTestId('window-chrome').getByText('SparkCue', { exact: true }).waitFor({ timeout: 15_000 })
  await page.getByRole('button', { name: '资料库' }).click()
  await page.getByText('面试资料', { exact: true }).waitFor({ timeout: 3_000 })

  const cards = page.getByTestId('document-card')
  const resumeCard = page.getByTestId('document-card').filter({ hasText: '测试候选人-简历.pdf' })
  assert(await cards.count() === 4, '历史资料未被加载到资料库')
  const legacyStatus = await page.getByTestId('document-status-legacy-resume').textContent()
  assert(legacyStatus === '可直接使用', `历史资料可用性状态异常：${legacyStatus}`)
  assert(await page.getByTestId('document-status-scanned-portfolio').textContent() === '可能不完整', 'OCR 警告资料缺少可用性状态')
  assert(await resumeCard.getByText('AI 可读取', { exact: false }).isVisible(), '资料卡没有说明 AI 可读取状态')
  assert(await resumeCard.getByText('负责实时语音面试辅助产品的设计', { exact: false }).isVisible(), '资料卡没有显示正文摘要')
  assert(await page.getByTestId('document-collection-resume').getByTestId('document-card').count() === 1, '简历没有被独立归类展示')
  assert(await page.getByTestId('document-collection-job-description').getByTestId('document-card').count() === 2, '岗位 JD 没有被独立归类展示')
  assert(await page.getByTestId('document-collection-supporting').getByTestId('document-card').count() === 1, '补充资料没有被独立归类展示')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-document-library.png'), fullPage: false, scale: 'css' })
  await page.getByTestId('document-collection-resume').scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(artifactDir, 'e2e-document-library-groups.png'), fullPage: false, scale: 'css' })

  await page.locator('.sidebar nav').getByRole('button', { name: '个人中心', exact: true }).click()
  assert(await page.getByText('可追溯的资料摘要', { exact: true }).isVisible(), '缺少本地用户画像')
  assert(await page.getByLabel('随简历更新').isChecked(), '用户画像未默认开启随简历更新')
  assert(!(await page.getByLabel('随面试复盘更新').isChecked()), '用户画像不应默认随面试复盘更新')
  await page.getByRole('button', { name: '资料库', exact: true }).click()

  await resumeCard.getByRole('button', { name: '查看内容' }).click()
  const dialog = page.getByRole('dialog', { name: '测试候选人-简历.pdf 的 AI 读取内容' })
  await dialog.waitFor({ state: 'visible', timeout: 3_000 })
  assert(await dialog.getByText('以下文字与 AI 检索使用的本机资料正文完全一致。', { exact: true }).isVisible(), '预览没有声明 AI 正文一致性')
  assert(await dialog.getByRole('button', { name: '智能视图' }).isVisible(), '缺少智能视图标签')
  assert(await dialog.getByRole('button', { name: 'AI 读取全文' }).isVisible(), '缺少 AI 读取全文标签')
  assert(await dialog.getByRole('button', { name: '原始文件' }).isVisible(), '缺少原始文件标签')
  assert(await dialog.getByTestId('structured-category-projects').isVisible(), '智能视图没有展示项目经历分区')
  assert(await dialog.getByTestId('structured-category-internship').isVisible(), '智能视图没有展示实习经历分区')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-document-smart-view.png'), fullPage: false, scale: 'css' })
  await dialog.getByRole('button', { name: '原始文件' }).click()
  await dialog.getByText('原始文件仍可用，可以用系统默认程序打开。', { exact: true }).waitFor({ timeout: 3_000 })
  await dialog.getByRole('button', { name: 'AI 读取全文' }).click()
  assert(await dialog.getByTestId('document-preview-content').textContent() === resumeContent, '预览正文与持久化检索正文不一致')
  const overlayBox = await page.locator('.document-preview-layer').boundingBox()
  const viewport = page.viewportSize() ?? await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  // innerWidth/innerHeight round to integer CSS pixels; DOMRect retains fractions
  // at Windows scaling/125% zoom. Allow only the subpixel rounding difference.
  assert(overlayBox && viewport && Math.abs(overlayBox.x) < 1 && Math.abs(overlayBox.y) < 1 && overlayBox.width >= viewport.width - 1 && overlayBox.height >= viewport.height - 1, `预览蒙层没有覆盖当前窗口：${JSON.stringify({ overlayBox, viewport })}`)
  const searchBox = await dialog.locator('.document-preview-search').boundingBox()
  const contentBox = await dialog.getByTestId('document-preview-content').boundingBox()
  assert(searchBox && contentBox && searchBox.y + searchBox.height <= contentBox.y, `搜索框与正文发生覆盖：${JSON.stringify({ searchBox, contentBox })}`)
  const previewText = await dialog.innerText()
  assert(previewText.includes('原生文字'), `预览缺少解析方式元数据：${previewText}`)
  await dialog.getByRole('button', { name: '复制全文' }).click()
  await dialog.getByRole('button', { name: '已复制全文' }).waitFor({ timeout: 3_000 })
  await dialog.getByLabel('搜索 AI 读取内容').fill('跨团队上线验证 灰度观察')
  await dialog.locator('mark').first().waitFor({ timeout: 3_000 })
  assert((await dialog.locator('mark').count()) === 1, '搜索没有在原文中高亮定位结果')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-document-preview.png'), fullPage: false, scale: 'css' })
  await dialog.getByRole('button', { name: '关闭资料预览' }).click()
  assert(!(await dialog.isVisible()), '资料预览无法关闭')

  const photoJdCard = page.getByTestId('document-card').filter({ hasText: '示例智面科技-AI 产品经理 JD.png' })
  await photoJdCard.getByRole('button', { name: '查看内容' }).click()
  const photoJdDialog = page.getByRole('dialog', { name: '示例智面科技-AI 产品经理 JD.png 的 AI 读取内容' })
  await photoJdDialog.waitFor({ state: 'visible', timeout: 3_000 })
  const photoJdBinding = photoJdDialog.getByLabel('JD 绑定信息')
  assert((await photoJdBinding.getAttribute('open')) === null, 'JD 绑定信息不应遮挡首次资料预览')
  assert(await photoJdBinding.getByText('已自动分类 · 展开校对', { exact: true }).isVisible(), '照片 JD 没有自动分类回填绑定信息')
  assert(await photoJdDialog.getByTestId('structured-category-responsibilities').isVisible(), '照片 JD 的岗位职责没有显示')
  assert(await photoJdDialog.getByTestId('structured-category-requirements').isVisible(), '照片 JD 的任职要求没有显示')
  assert((await photoJdDialog.innerText()).includes('负责本地 OCR 资料导入'), '照片 JD 的 OCR 正文被错误隐藏')
  const smartViewBox = await photoJdDialog.getByLabel('智能视图').boundingBox()
  assert(smartViewBox && smartViewBox.height >= 150, `照片 JD 的智能视图可用高度不足：${JSON.stringify(smartViewBox)}`)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-photo-jd-smart-view.png'), fullPage: false, scale: 'css' })
  await photoJdBinding.locator('summary').click()
  assert(await photoJdDialog.getByLabel('公司名称').inputValue() === '示例智面科技', '照片 JD 未自动填入公司名称')
  assert(await photoJdDialog.getByLabel('岗位名称').inputValue() === 'AI 产品经理', '照片 JD 未自动填入岗位名称')
  assert((await photoJdDialog.locator('textarea[aria-label="岗位职责"]').inputValue()).includes('负责本地 OCR 资料导入'), '照片 JD 未自动填入岗位职责')
  assert((await photoJdDialog.getByLabel('岗位需求').inputValue()).includes('具备用户研究'), '照片 JD 未自动填入任职要求')
  assert(await photoJdDialog.getByLabel('其他项').isVisible(), 'JD 绑定信息缺少未分类文字的其他项')
  const metadataScrollState = await photoJdBinding.locator('.jd-metadata-body').evaluate((element) => {
    element.scrollTop = element.scrollHeight
    return { clientHeight: element.clientHeight, scrollHeight: element.scrollHeight, scrollTop: element.scrollTop }
  })
  assert(metadataScrollState.scrollHeight > metadataScrollState.clientHeight && metadataScrollState.scrollTop > 0, `展开 JD 绑定信息后，表单内容不能向下滚动到底部：${JSON.stringify(metadataScrollState)}`)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-photo-jd-autofill.png'), fullPage: false, scale: 'css' })
  await photoJdDialog.getByRole('button', { name: '关闭资料预览' }).click()

  await page.locator('.sidebar nav').getByRole('button', { name: '个人中心', exact: true }).click()
  const profilePanel = page.getByLabel('用户画像')
  await profilePanel.getByLabel('我的补充备注').fill('优先练习 STAR 表达。')
  await profilePanel.getByRole('button', { name: '保存备注' }).click()
  const profileHistory = profilePanel.locator('.profile-history')
  await profileHistory.locator('summary').click()
  const revisionItem = profileHistory.getByTestId('profile-history-item').first()
  assert(await revisionItem.getByText('资料', { exact: false }).isVisible(), '历史版本缺少资料概览')
  assert((await revisionItem.locator('.profile-revision-keywords span').count()) > 0, '历史版本缺少关键词')
  await revisionItem.getByRole('button', { name: '查看' }).click()
  const revisionDialog = page.getByRole('dialog', { name: /画像版本 V\d+ 预览/ })
  await revisionDialog.waitFor({ state: 'visible', timeout: 3_000 })
  await revisionDialog.getByRole('heading', { name: '资料原文片段', exact: true }).waitFor({ state: 'visible' })
  await page.screenshot({ path: path.join(artifactDir, 'profile-revision-first-frame.png'), fullPage: false, scale: 'css' })
  assert(await revisionDialog.getByText('资料原文片段', { exact: true }).isVisible(), '历史版本预览缺少资料原文')
  assert(await revisionDialog.getByText('资料范围推断', { exact: true }).isVisible(), '历史版本预览缺少推断内容')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-profile-revision-preview.png'), fullPage: false, scale: 'css' })
  await revisionDialog.getByRole('button', { name: '关闭版本预览' }).click()
  await profilePanel.scrollIntoViewIfNeeded()
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-profile-overview.png'), fullPage: false, scale: 'css' })

  await page.getByRole('button', { name: '资料库', exact: true }).click()
  const feedback = page.getByTestId('import-feedback-panel')
  assert(await feedback.isVisible(), '缺少持久化导入反馈面板')
  assert(await feedback.getByText('项目作品集-扫描件.pdf', { exact: true }).isVisible(), '缺少 OCR 警告记录')
  assert(await feedback.getByText('无法读取的作品集.pdf', { exact: true }).isVisible(), '缺少失败导入记录')
  assert(await feedback.getByText('导入失败，AI 不会读取这份资料。', { exact: true }).isVisible(), '失败记录没有给出可理解结论')
  assert(await feedback.getByText('第 3 页没有识别到可用文字。', { exact: true }).isVisible(), '警告记录没有保留具体页码')

  await page.getByRole('button', { name: '实时面试' }).click()
  await page.getByPlaceholder('例如：产品经理').fill('产品经理')
  const resumeCode = await page.locator('#resume-short-id-options option').first().getAttribute('value')
  assert(resumeCode, '缺少可选择的简历短编号')
  await page.getByLabel('主简历编号').fill(resumeCode)
  await page.getByLabel('JD 编号').fill('JD-TEST-0001')
  await page.getByRole('button', { name: '识别并校验资料' }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '开始面试' }).click()
  await page.locator('.citation-chip').first().waitFor({ timeout: 15_000 })
  assert(await page.locator('.citation-chip').count() >= 1, '带资料依据的回答没有展示可点击引用')
  await page.locator('.citation-chip').first().click()
  const citationDialog = page.getByRole('dialog', { name: '测试候选人-简历.pdf 的 AI 读取内容' })
  await citationDialog.waitFor({ state: 'visible', timeout: 5_000 })
  await citationDialog.getByRole('button', { name: 'AI 读取全文' }).click()
  const citationSearch = citationDialog.getByLabel('搜索 AI 读取内容')
  assert((await citationSearch.inputValue()).length > 0, '点击资料引用后没有带入原文定位关键词')
  const citationMarks = await citationDialog.locator('mark').count()
  assert(citationMarks > 0, `资料引用未在原文中定位：${JSON.stringify({ search: await citationSearch.inputValue(), preview: (await citationDialog.getByTestId('document-preview-content').textContent())?.slice(0, 240) })}`)
  process.stdout.write(JSON.stringify({
    passed: true,
    checked: ['历史资料兼容', '简历/JD/补充资料分区', '照片 JD OCR 正文智能视图', 'JD 公司/岗位/职责/要求自动回填', '画像卡片说明与长文本截断', '画像历史概览/关键词/预览', '资料可用性状态', '正文摘要', '智能分块', '全页预览蒙层', 'AI 读取正文预览', '搜索框布局与高亮', '复制全文', 'OCR 元数据', '本地原文件状态', '持久导入警告', '持久失败反馈', '回答资料引用跳转']
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true })
}
