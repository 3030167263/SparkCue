// Test harness only. Existing layout tests already show/focus their own window.
// Apply the same explicit foreground condition to interaction-only fixtures.
import { _electron as electron } from 'playwright-core'
const launch = electron.launch.bind(electron)
electron.launch = async (...args) => {
  const app = await launch(...args)
  const end = Date.now() + 10000
  let ready = false
  while (!ready && Date.now() < end) {
    ready = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return false
      const initialVisible = win.isVisible(), initialMinimized = win.isMinimized()
      if (initialMinimized) win.restore()
      win.show(); win.focus(); win.webContents.invalidate()
      return { initialVisible, initialMinimized, nowVisible: win.isVisible() }
    })
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 50))
  }
  if (!ready) { await app.close(); throw new Error('Test window not created') }
  console.log(`VISIBLE_FIXTURE ${JSON.stringify(ready)}`)
  return app
}
