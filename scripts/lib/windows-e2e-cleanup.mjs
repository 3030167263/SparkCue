import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import path from 'node:path'

const execute = promisify(execFile)
const normalize = (value) => path.win32.resolve(value).toLowerCase()

// Never select by application name alone: a normal user window must survive.
export function ownedElectronRoots(processes, { parentPid, startedAt, projectDir, temporaryRoot, ownedProfiles = [] }) {
  const executables = ['dist/win-unpacked/SparkCue.exe', 'node_modules/electron/dist/electron.exe'].map((file) => normalize(path.win32.join(projectDir, file)))
  return processes.filter((process) => {
    if (!Number.isInteger(process.ProcessId) || process.ProcessId <= 0 || !process.ExecutablePath || !executables.includes(normalize(process.ExecutablePath))) return false
    if (!(Date.parse(process.CreatedAt) >= Date.parse(startedAt))) return false
    const command = process.CommandLine ?? ''
    const match = command.match(/"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s"]+)/)
    const profile = match?.slice(1).find(Boolean)
    return Boolean(profile && normalize(path.win32.dirname(profile)) === normalize(temporaryRoot) && /^(sparkcue-|interview-copilot-e2e-)/i.test(path.win32.basename(profile)) && (process.ParentProcessId === parentPid || ownedProfiles.some((owned) => normalize(owned) === normalize(profile))) && /(?:^|[\s"])--inspect=0(?=[\s"]|$)/.test(command) && /(?:^|[\s"])--remote-debugging-port=0(?=[\s"]|$)/.test(command))
  })
}

export async function cleanupFailedWindowsE2e({ parentPid, startedAt, projectDir, ownedProfiles = [] }) {
  const result = { attempted: process.platform === 'win32', terminatedPids: [], errors: [] }
  if (!result.attempted) return result
  if (!Number.isInteger(parentPid) || parentPid <= 0) throw new Error('Invalid owned test process ID')
  const filter = ownedProfiles.length ? "| Where-Object {$_.Name -eq 'electron.exe' -or $_.Name -eq 'SparkCue.exe'}" : `-Filter 'ParentProcessId=${parentPid}'`
  const query = `Get-CimInstance Win32_Process ${filter} | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,@{Name='CreatedAt';Expression={$_.CreationDate.ToString('o')}} | ConvertTo-Json -Compress`
  const options = { parentPid, startedAt, projectDir, temporaryRoot: tmpdir(), ownedProfiles }
  try {
    const readRoots = async () => {
      const { stdout } = await execute('powershell.exe', ['-NoProfile', '-Command', query], { windowsHide: true, timeout: 10_000 })
      const parsed = stdout.trim() ? JSON.parse(stdout) : []
      return ownedElectronRoots(Array.isArray(parsed) ? parsed : [parsed], options)
    }
    for (const root of await readRoots()) {
      // Revalidate identity immediately before stopping the owned process tree.
      if (!(await readRoots()).some((current) => current.ProcessId === root.ProcessId && current.CreatedAt === root.CreatedAt)) continue
      await execute('taskkill.exe', ['/PID', String(root.ProcessId), '/T', '/F'], { windowsHide: true, timeout: 10_000 })
      result.terminatedPids.push(root.ProcessId)
    }
  } catch (error) {
    // Do not log command lines, environment variables, or user configuration.
    result.errors.push(`Owned test process cleanup failed (${error.code ?? 'unknown'})`)
  }
  return result
}
