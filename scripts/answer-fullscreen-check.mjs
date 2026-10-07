import { writeFile } from 'node:fs/promises'

// Playwright's viewport-sized screenshots can crop Electron at non-default zoom.
// Capture the real webContents surface for visual acceptance instead.
export async function captureAnswerWindow(application, target) {
  const data = await application.evaluate(async ({ BrowserWindow }) => {
    const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage()
    return image.toPNG().toString('base64')
  })
  await writeFile(target, Buffer.from(data, 'base64'))
}

export async function checkAnswerFullscreen(application, page, running, buttonName) {
  try {
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true))
    await page.waitForTimeout(300)
    const fullscreen = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())
    const geometry = await running.getByRole('button', { name: buttonName }).evaluate((button) => {
      const rect = button.getBoundingClientRect(), hit = document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)
      return { visible: rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth && (hit === button || button.contains(hit)), width: innerWidth, height: innerHeight,
        rootOverflow: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth }
    })
    if (!fullscreen || !geometry.visible || geometry.rootOverflow) throw new Error(`全屏作答检查失败：${JSON.stringify({ fullscreen, ...geometry })}`)
    return { fullscreen, ...geometry }
  } finally {
    await application.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setFullScreen(false); window.webContents.setZoomFactor(1); window.setContentSize(1366,768) })
    await page.waitForTimeout(200)
  }
}
