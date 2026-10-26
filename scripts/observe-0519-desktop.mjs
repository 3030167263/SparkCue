import { _electron as electron } from 'playwright-core'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..')
const proof = JSON.parse(await readFile(path.join(root, 'work/0.5.19/desktop-identity-utf8/report.json'), 'utf8'))
const app = await electron.launch({ executablePath: proof.createdExecutable, args: [], env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: proof.profile, APPDATA: proof.profile, LOCALAPPDATA: proof.profile } })
await (await app.firstWindow()).getByTestId('window-chrome').waitFor()
console.log(JSON.stringify({ profile: proof.profile, executable: proof.createdExecutable, pid: app.process().pid }))
const stop = path.join(root, 'work/0.5.19/desktop-observation-stop')
const states = []
try {
  for (let i = 0; i < 1200; i++) {
    states.push(await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; return { at: Date.now(), visible: window.isVisible(), bounds: window.getBounds() } }))
    if (await readFile(stop).then(() => true, () => false)) break
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
} finally { await app.close(); await writeFile(path.join(root, 'work/0.5.19/desktop-observation.json'), JSON.stringify(states, null, 2)) }
