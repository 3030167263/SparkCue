import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import identity from '../build/windows-identity.json'
import packageMetadata from '../package.json'

describe('default external Windows identity', () => {
  it('uses the EXE filename for task-manager description and external product label', () => {
    expect(identity.originalFilename).toBe(`${identity.executableName}.exe`)
    expect(identity.fileDescription).toBe(identity.originalFilename)
    expect(identity.productName).toBe(identity.originalFilename)
    expect(identity.companyName).toBe(packageMetadata.author)
    expect(identity.icon).toBe('build/windows-application.ico')
  })
  it('takes the runtime app name from the description without changing the data directory', () => {
    const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
    expect(main).toContain('app.setName(windowsIdentity.fileDescription)')
    expect(main).toContain("path.join(app.getPath('appData'), 'interview-copilot-mvp')")
    const ui = readFileSync(new URL('../src/renderer/src/App.tsx', import.meta.url), 'utf8')
    expect(ui).toContain('SparkCue')
    expect(ui).toContain('sparkcue-mark.svg')
  })
})
