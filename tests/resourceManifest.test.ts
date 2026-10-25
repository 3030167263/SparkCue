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
  it('uses the installed builder per-launch extraction branch', async () => {
    const config = createRequire(import.meta.url)('../electron-builder.config.cjs')
    const builder = await readFile('node_modules/app-builder-lib/out/targets/nsis/NsisTarget.js', 'utf8')
    expect(config.portable.unpackDirName).toBe(true)
    expect(builder).toContain('typeof unpackDirName === "string" || !unpackDirName')
    const unpackDirName = config.portable.unpackDirName
    expect(typeof unpackDirName === 'string' || !unpackDirName).toBe(false)
  })
})
