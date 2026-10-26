import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
const { writeResourceManifest, verifyResourceManifest } = createRequire(import.meta.url)('../scripts/resource-manifest.cjs')
describe('complete portable resource manifest', () => {
  it('detects missing or changed external scripts even when ASAR is intact', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'sparkcue-manifest-'))
    try {
      await mkdir(path.join(root, 'scripts')); await mkdir(path.join(root, 'assets'))
      for (const name of ['app.asar', 'scripts/funasr-server.py', 'scripts/start-local-asr.ps1', 'scripts/funasr-requirements.txt', 'scripts/prepare-ocr.ps1', 'scripts/ocr-worker.py', 'scripts/ocr-requirements.txt', 'assets/sparkcue.png', 'assets/windows-application.ico']) await writeFile(path.join(root, name), name)
      const manifest = await writeResourceManifest(root)
      expect((await verifyResourceManifest(root)).files).toEqual(manifest.files)
      await writeFile(path.join(root, 'scripts/funasr-server.py'), 'wrong')
      await expect(verifyResourceManifest(root)).rejects.toThrow('资源不完整')
      await rm(path.join(root, 'scripts/funasr-server.py'))
      await expect(verifyResourceManifest(root)).rejects.toThrow()
    } finally { await rm(root, { recursive: true, force: true }) }
  })
  it('ships an x64 application directory without the 32-bit NSIS launcher', async () => {
    const config = createRequire(import.meta.url)('../electron-builder.config.cjs')
    const pkg = JSON.parse(await readFile('package.json', 'utf8'))
    expect(config.win.target).toBe('dir')
    expect(config.portable).toBeUndefined()
    expect(pkg.scripts['dist:win']).toContain('--win dir --x64')
    expect(pkg.scripts['dist:win']).not.toContain('--win portable')
  })
})
