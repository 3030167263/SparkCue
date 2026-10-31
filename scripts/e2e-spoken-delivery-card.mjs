// Native component fixture only. Not a live-model or complete interview test.
import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = process.cwd(), directory = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR || 'work/0.5.21/r8-block4-component')
await mkdir(directory, { recursive: true })
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-delivery-card-'))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { asr: { mode: 'demo', localAutoStart: false } }, sessions: [], documents: [] }))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
const compiled = await build({ stdin: { contents: `import {createElement} from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {SpeechSupportCard} from './src/renderer/src/components/SpeechSupportCard'; import {CHAT_ACKNOWLEDGEMENT_MESSAGE,CHAT_FACTS_ONLY_MESSAGE} from './src/shared/spokenDelivery';
export const html = [CHAT_ACKNOWLEDGEMENT_MESSAGE,CHAT_FACTS_ONLY_MESSAGE].map((message,index) => renderToStaticMarkup(createElement(SpeechSupportCard,{support:{version:3,status:'partial',citations:[],supplements:[],warnings:[],sourceCheck:{used:[],rejected:[],missingSlots:[],deliveryIssues:[{code:index?'chat-facts-only':'chat-acknowledgement-only',message}]}}}))).join('<hr/>') + renderToStaticMarkup(createElement(SpeechSupportCard,{support:{version:3,status:'partial',citations:[],supplements:[],warnings:[],sourceCheck:{used:[],rejected:[],missingSlots:[],planCoverage:[{partId:'q1',slots:[{id:'path',description:'主处理路径',status:'received'},{id:'completion',description:'完成标准',status:'missing'},{id:'test',description:'验证办法',status:'unverified'}]}]}}}));`, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'cjs' })
const compiledPath = path.join(directory, 'compiled-card.cjs')
await writeFile(compiledPath, compiled.outputFiles[0].text)
const { html } = createRequire(import.meta.url)(compiledPath)
const assets = path.join(root, 'out/renderer/assets')
const css = (await Promise.all((await readdir(assets)).filter(name => name.endsWith('.css')).map(name => readFile(path.join(assets, name), 'utf8')))).join('\n')
let app
const report = { passed: false, scope: 'Native component fixture with production CSS; synthetic content, no model or complete interview test.', paidCalls: 0, searchCalls: 0, checks: [] }
try {
  app = await electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [root], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  const page = await app.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1366, 768); win.show(); win.focus() })
  await page.setContent(`<html data-theme="clear"><head><style>${css}</style></head><body><main style="padding:24px;max-width:980px"><h1>回答完整性提示检查</h1><p>本地组件测试：合成内容，未调用模型。</p>${html}</main></body></html>`)
  const notices = page.getByTestId('spoken-delivery-issue')
  assert.equal(await notices.count(), 2)
  for (const notice of await notices.all()) {
    assert.ok(await notice.isVisible())
    assert.equal(await notice.evaluate(node => Boolean(node.closest('details'))), false)
    const box = await notice.boundingBox(); assert.ok(box && box.width > 100 && box.height > 10)
  }
  report.checks.push('both-specific-causes-visible', 'not-hidden-in-collapsed-details', 'production-css-applied')
  await page.screenshot({ path: path.join(directory, 'delivery-notices.png') })
  await page.locator('.speech-support-card').evaluateAll(nodes => nodes.slice(0, 2).forEach(node => node.remove()))
  await page.locator('hr').evaluateAll(nodes => nodes.forEach(node => node.remove()))
  const coverage = page.getByTestId('spoken-plan-coverage')
  await coverage.locator('summary').click()
  for (const text of ['主处理路径：已收到对应正文', '完成标准：未收到有效的对应段落', '验证办法：未标记，暂不能自动核对']) assert.ok((await coverage.innerText()).includes(text))
  assert.ok(await coverage.isVisible())
  await page.screenshot({ path: path.join(directory, 'plan-coverage.png') })
  report.checks.push('plan-received-missing-unverified-displayed-separately', 'plan-check-does-not-claim-semantic-acceptance')
  report.passed = true
} catch (error) { report.error = error.stack; process.exitCode = 1 }
finally { if (app) await app.close(); await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)) }
