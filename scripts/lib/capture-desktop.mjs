import { writeFile } from 'node:fs/promises'

/** Capture the actual scaled desktop surface, not a CSS-size element crop. */
export async function captureDesktop(application, filename) {
  const png = await application.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window.isMinimized()) window.restore()
    window.showInactive()
    window.webContents.invalidate()
    return (await window.webContents.capturePage(undefined, { stayAwake: true })).toPNG().toString('base64')
  })
  await writeFile(filename, Buffer.from(png, 'base64'))
}
