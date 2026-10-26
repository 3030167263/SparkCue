// Reads only account availability. The key and financial amounts never leave
// the Electron main process or enter logs, reports, or the renderer.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
export async function checkPreparationBalance(application) {
  const userData = await application.evaluate(({ app }) => app.getPath('userData'))
  const secrets = JSON.parse(await readFile(path.join(userData, 'provider-secrets.json'), 'utf8'))
  return application.evaluate(async ({ safeStorage }, encoded) => {
    const key = safeStorage.decryptString(Buffer.from(encoded, 'base64'))
    const response = await fetch('https://api.deepseek.com/user/balance', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000), redirect: 'error' })
    if (!response.ok) return { at: Date.now(), status: response.status, available: false }
    const body = await response.json()
    return { at: Date.now(), status: response.status, available: body.is_available === true }
  }, secrets.deepseek)
}
