/** Late service updates must not access Electron objects after window teardown. */
export interface WindowEventTarget {
  isDestroyed(): boolean
  webContents: { isDestroyed(): boolean; send(channel: string, payload: unknown): void }
}

export function sendWindowEvent(window: WindowEventTarget | null, channel: string, payload: unknown): boolean {
  if (!window || window.isDestroyed()) return false
  const contents = window.webContents
  if (contents.isDestroyed()) return false
  contents.send(channel, payload)
  return true
}
