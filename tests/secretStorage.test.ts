import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const runtime = vi.hoisted(() => ({ userData: '', encryptionAvailable: true }))

vi.mock('electron', () => ({
  app: { getPath: () => runtime.userData },
  safeStorage: {
    isEncryptionAvailable: () => runtime.encryptionAvailable,
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`, 'utf8'),
    decryptString: (value: Buffer) => {
      const encoded = value.toString('utf8')
      if (!encoded.startsWith('encrypted:')) throw new Error('ciphertext cannot be decrypted')
      return encoded.slice('encrypted:'.length)
    }
  }
}))

import { getSecret, hasSecret, setSecret } from '../src/main/services/storage'

describe('Windows secret storage status', () => {
  beforeEach(async () => {
    runtime.userData = await mkdtemp(path.join(tmpdir(), 'sparkcue-secrets-'))
    runtime.encryptionAvailable = true
  })

  afterEach(async () => {
    await rm(runtime.userData, { recursive: true, force: true })
  })

  it('reports a key as configured only after it can be decrypted', async () => {
    await setSecret('deepseek', 'test-secret')
    expect(await hasSecret('deepseek')).toBe(true)
    expect(await getSecret('deepseek')).toBe('test-secret')
    expect(await readFile(path.join(runtime.userData, 'provider-secrets.json'), 'utf8')).not.toContain('test-secret')
  })

  it('does not mistake stale ciphertext for a usable API key', async () => {
    await writeFile(path.join(runtime.userData, 'provider-secrets.json'), JSON.stringify({ deepseek: Buffer.from('stale-ciphertext').toString('base64') }), 'utf8')
    expect(await getSecret('deepseek')).toBe('')
    expect(await hasSecret('deepseek')).toBe(false)
  })

  it('reports keys as unavailable when Windows encryption is unavailable', async () => {
    await setSecret('deepseek', 'test-secret')
    runtime.encryptionAvailable = false
    expect(await hasSecret('deepseek')).toBe(false)
  })
})
