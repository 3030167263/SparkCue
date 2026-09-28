import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const providerId = process.argv[2]
const profile = process.argv[3]
if (!providerId || !profile) throw new Error('Usage: node scripts/refresh-provider-secret.mjs <provider-id> <profile-path>')

const secret = await new Promise((resolve, reject) => {
  process.stdin.setEncoding('utf8')
  process.stdin.setRawMode?.(true)
  process.stdin.resume()
  process.stdin.once('data', (value) => {
    process.stdin.setRawMode?.(false)
    process.stdin.pause()
    resolve(value.trim())
  })
  process.stdin.once('error', reject)
})
if (!secret) throw new Error('No secret was provided on standard input')

let application
try {
  application = await electron.launch({
    executablePath: require('electron'),
    args: [projectDir],
    cwd: projectDir,
    env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: path.resolve(profile) },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  await page.evaluate(async ({ id, value }) => {
    await window.interviewApi.secrets.set(id, value)
  }, { id: providerId, value: secret })
  const available = await page.evaluate((id) => window.interviewApi.secrets.has(id), providerId)
  if (!available) throw new Error('Encrypted secret could not be read back')
  console.log(JSON.stringify({ providerId, saved: true, readBack: true }))
} finally {
  await application?.close()
}
