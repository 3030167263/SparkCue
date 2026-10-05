import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { cleanupFailedWindowsE2e, ownedElectronRoots } from './lib/windows-e2e-cleanup.mjs'

const options = { parentPid: 1234, startedAt: '2026-10-05T08:00:00Z', projectDir: 'C:\\work\\sparkcue', temporaryRoot: 'C:\\temp' }
const root = { ProcessId: 5678, ParentProcessId: 1234, CreatedAt: '2026-10-05T08:00:01Z', ExecutablePath: 'C:\\work\\sparkcue\\dist\\win-unpacked\\SparkCue.exe', CommandLine: '"C:\\work\\sparkcue\\dist\\win-unpacked\\SparkCue.exe" "--inspect=0" "--remote-debugging-port=0" "--user-data-dir=C:\\temp\\sparkcue-integrated-01-30-test"' }
let checks = 0
function check(process, count) { assert.equal(ownedElectronRoots([process], options).length, count); checks++ }
check(root, 1)
check({ ...root, ParentProcessId: 9999 }, 0)
check({ ...root, ProcessId: -1 }, 0)
check({ ...root, CreatedAt: '2026-10-05T07:59:59Z' }, 0)
check({ ...root, CreatedAt: 'invalid' }, 0)
check({ ...root, ExecutablePath: 'C:\\other\\SparkCue.exe' }, 0)
check({ ...root, ExecutablePath: null }, 0)
check({ ...root, CommandLine: root.CommandLine.replace('C:\\temp\\sparkcue-integrated-01-30-test', 'C:\\user\\sparkcue-real') }, 0)
check({ ...root, CommandLine: root.CommandLine.replace('sparkcue-integrated-01-30-test', 'normal-user-profile') }, 0)
check({ ...root, CommandLine: root.CommandLine.replace('--inspect=0', '--inspect=1') }, 0)
check({ ...root, CommandLine: root.CommandLine.replace('--remote-debugging-port=0', '--remote-debugging-port=1') }, 0)
check({ ...root, CommandLine: root.CommandLine.replace('--inspect=0', '--inspect=01') }, 0)
check({ ...root, CommandLine: root.CommandLine.replace('--remote-debugging-port=0', '--remote-debugging-port=01') }, 0)
check({ ...root, ExecutablePath: 'c:/WORK/SPARKCUE/dist/win-unpacked/SparkCue.exe' }, 1)
check({ ...root, ExecutablePath: 'C:\\work\\sparkcue\\node_modules\\electron\\dist\\electron.exe' }, 1)
check({ ...root, CommandLine: '--inspect=0 --remote-debugging-port=0 --user-data-dir="C:\\temp\\sparkcue-test"' }, 1)
check({ ...root, CommandLine: '--inspect=0 --remote-debugging-port=0 --user-data-dir=C:\\temp\\sparkcue-test' }, 1)
assert.equal(ownedElectronRoots([{ ...root, ParentProcessId: 9999 }], { ...options, ownedProfiles: ['C:\\temp\\sparkcue-integrated-01-30-test'] }).length, 1)
assert.equal(ownedElectronRoots([{ ...root, ParentProcessId: 9999 }], { ...options, ownedProfiles: ['C:\\temp\\sparkcue-different-test'] }).length, 0)
checks += 2
const dryRun = await cleanupFailedWindowsE2e({ parentPid: process.pid, startedAt: new Date().toISOString(), projectDir: process.cwd() })
assert.deepEqual(dryRun.terminatedPids, [])
assert.deepEqual(dryRun.errors, [])
checks++
console.log(`Windows E2E ownership checks passed: ${checks}; no process terminated; not product acceptance`)

if (process.platform === 'win32' && process.argv.includes('--native')) {
  const execute = promisify(execFile)
  const projectDir = path.resolve(import.meta.dirname, '..')
  const temporaryRoot = path.resolve(tmpdir())
  const profile = await mkdtemp(path.join(temporaryRoot, 'sparkcue-cleanup-owned-'))
  assert.equal(path.dirname(profile).toLowerCase(), temporaryRoot.toLowerCase())
  assert(path.basename(profile).startsWith('sparkcue-cleanup-owned-'))
  const originalProfile = path.join(process.env.APPDATA, 'interview-copilot-mvp')
  const hashes = () => Promise.all(['interview-state.json', 'prompt-workspace.json', 'provider-secrets.json', 'Local State'].map(async (file) => createHash('sha256').update(await readFile(path.join(originalProfile, file))).digest('hex')))
  const originalHashes = await hashes()
  let host
  let childPid
  const startedAt = new Date().toISOString()
  let passed = false
  try {
    await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ providers: [], documents: [], sessions: [], settings: { activeProviderId: 'mock', asr: { mode: 'demo', localAutoStart: false } } }))
    // Start an actual isolated window; then terminate only this owned test host
    // without running its JS cleanup hooks, reproducing the orphan boundary.
    const code = `const {_electron}=require('playwright-core'); (async()=>{const app=await _electron.launch({executablePath:process.argv[1],args:[process.argv[2],'--user-data-dir='+process.argv[3]],cwd:process.argv[2],env:process.env});const page=await app.firstWindow();await page.getByTestId('window-chrome').waitFor({timeout:15000});console.log(app.process().pid);setInterval(()=>{},1000)})().catch(()=>process.exit(1));`
    host = spawn(process.execPath, ['-e', code, path.join(projectDir, 'node_modules/electron/dist/electron.exe'), projectDir, profile], { cwd: projectDir, windowsHide: true, env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile } })
    childPid = await new Promise((resolve, reject) => {
      let output = ''
      const timer = setTimeout(() => reject(new Error('Controlled window did not become ready')), 25_000)
      host.stdout.on('data', (chunk) => {
        output += chunk.toString()
        if (/^\d+\s*$/.test(output)) { clearTimeout(timer); resolve(Number(output.trim())) }
      })
      host.once('error', (error) => { clearTimeout(timer); reject(error) })
      host.once('exit', () => { clearTimeout(timer); reject(new Error('Controlled host exited before window ready')) })
    })
    assert(Number.isInteger(childPid) && childPid > 0)
    const hostExited = new Promise((resolve) => host.once('exit', resolve))
    await execute('taskkill.exe', ['/PID', String(host.pid), '/F'], { windowsHide: true, timeout: 10_000 })
    await hostExited
    const result = await cleanupFailedWindowsE2e({ parentPid: host.pid, startedAt, projectDir, ownedProfiles: [profile] })
    assert.equal(result.terminatedPids.length, 1)
    assert.deepEqual(result.errors, [])
    const query = await execute('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${result.terminatedPids[0]}').Count`], { windowsHide: true, timeout: 10_000 })
    assert.equal(query.stdout.trim(), '0')
    assert.deepEqual(await hashes(), originalHashes)
    passed = true
    const reportDir = path.join(projectDir, 'work/p0/phase-10')
    await mkdir(reportDir, { recursive: true })
    await writeFile(path.join(reportDir, 'windows-e2e-cleanup-controlled.json'), JSON.stringify({ passed, controlledValidatorTests: checks, controlledNativeChildCleanup: true, finalAcceptance: false, originalProfileUnmodified: true, noModelRequests: true, terminatedPids: result.terminatedPids, finishedAt: new Date().toISOString() }, null, 2))
    console.log('Controlled native test-child cleanup passed; original profile unchanged; not product acceptance')
  } finally {
    if (!passed && host?.pid) {
      if (host.exitCode === null) await execute('taskkill.exe', ['/PID', String(host.pid), '/F'], { windowsHide: true, timeout: 10_000 }).catch(() => undefined)
      await cleanupFailedWindowsE2e({ parentPid: host.pid, startedAt, projectDir, ownedProfiles: [profile] })
    }
    // Only remove this exact, previously validated, freshly created fixture.
    if (passed) await rm(profile, { recursive: true, force: true })
  }
}
