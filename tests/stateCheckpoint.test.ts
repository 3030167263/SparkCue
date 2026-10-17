import { describe, expect, it, vi } from 'vitest'
import { StateCheckpoint } from '../src/renderer/src/store/stateCheckpoint'

describe('quit persistence checkpoint', () => {
  it('does not overwrite newer main-process data with an unchanged renderer', async () => {
    let disk = { value: 'initial' }
    const write = vi.fn(async (snapshot: typeof disk) => { disk = snapshot })
    const checkpoint = new StateCheckpoint(write)
    checkpoint.initialize({ value: 'initial' })
    disk = { value: 'newer main-process save' }
    await checkpoint.flush(() => ({ value: 'initial' }))
    expect(write).not.toHaveBeenCalled()
    expect(disk.value).toBe('newer main-process save')
  })

  it('waits for in-flight saves and preserves genuinely unsaved partial transcripts', async () => {
    let finish!: () => void
    const write = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve })).mockResolvedValue(undefined)
    const checkpoint = new StateCheckpoint<{ value: string }>(write)
    checkpoint.initialize({ value: 'initial' })
    const pending = checkpoint.save({ value: 'final transcript' })
    const flushed = checkpoint.flush(() => ({ value: 'latest partial transcript' }))
    expect(write).toHaveBeenCalledTimes(1)
    finish(); await pending; await flushed
    expect(write).toHaveBeenCalledTimes(2)
    expect(write).toHaveBeenLastCalledWith({ value: 'latest partial transcript' })
  })

  it('retries failed pending writes and rejects exit when persistence still fails', async () => {
    const write = vi.fn().mockRejectedValue(new Error('disk full'))
    const checkpoint = new StateCheckpoint<{ value: string }>(write)
    checkpoint.initialize({ value: 'initial' })
    await expect(checkpoint.save({ value: 'edited' })).rejects.toThrow('disk full')
    await expect(checkpoint.flush(() => ({ value: 'edited' }))).rejects.toThrow('disk full')
    expect(write).toHaveBeenCalledTimes(2)
  })
})
