import { afterEach, expect, it, vi } from 'vitest'
import { atomicRenameWithRetry } from '../src/main/services/atomicRename'
afterEach(() => vi.useRealTimers())
it('retries bounded Windows sharing failures without deleting the destination', async () => {
  vi.useFakeTimers()
  const sharing = Object.assign(new Error('locked'), { code: 'EPERM' })
  const rename = vi.fn().mockRejectedValueOnce(sharing).mockRejectedValueOnce(sharing).mockResolvedValue(undefined)
  const pending = atomicRenameWithRetry('temp', 'last-good', rename)
  await vi.runAllTimersAsync(); await pending
  expect(rename).toHaveBeenCalledTimes(3)
  expect(rename).toHaveBeenLastCalledWith('temp', 'last-good')
})
it('surfaces permanent failures and exhausts transient retries', async () => {
  vi.useFakeTimers()
  const denied = Object.assign(new Error('locked'), { code: 'EACCES' })
  const rename = vi.fn().mockRejectedValue(denied)
  const rejected = expect(atomicRenameWithRetry('temp', 'last-good', rename)).rejects.toBe(denied)
  await vi.runAllTimersAsync(); await rejected
  expect(rename).toHaveBeenCalledTimes(5)
  const missing = vi.fn().mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))
  await expect(atomicRenameWithRetry('temp', 'last-good', missing)).rejects.toThrow('missing')
  expect(missing).toHaveBeenCalledTimes(1)
})
