import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import path from 'node:path'
import { mkdtemp, copyFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { checkPreparationBalance } from './lib/0519-balance.mjs'
const root = path.resolve(import.meta.dirname, '..'), source = path.join(root, 'work/0.5.19/real/profile'), profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-balance-'))
for (const name of ['provider-secrets.json', 'Local State']) await copyFile(path.join(source, name), path.join(profile, name))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { captureProtection: false, asr: { mode: 'demo', localAutoStart: false } }, documents: [], sessions: [] }))
const app = await electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [root], env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile } })
try { await app.firstWindow({ timeout: 20000 }); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide()); console.log(JSON.stringify(await checkPreparationBalance(app))) }
finally { await app.close() }
