import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const projectDir = path.resolve(import.meta.dirname, '..')
const executable = path.resolve(process.env.PORTABLE_EXECUTABLE?.trim() || path.join(projectDir, 'dist', 'SparkCue 0.5.5.exe'))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-portable-smoke-'))
const escapedProfile = profile.replaceAll("'", "''")
const launcher = spawn(executable, [`--user-data-dir=${profile}`], {
  cwd: projectDir,
  detached: true,
  windowsHide: true,
  stdio: 'ignore'
})
launcher.unref()

const query = `$OutputEncoding = [System.Text.UTF8Encoding]::new(); [Console]::OutputEncoding = $OutputEncoding; $items = @(Get-CimInstance Win32_Process -Filter "Name = 'SparkCue.exe'" | Where-Object { $_.CommandLine -like '*${escapedProfile}*' }); $result = @($items | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; [pscustomobject]@{ processId = $_.ProcessId; title = $p.MainWindowTitle; commandLine = $_.CommandLine } }); $result | ConvertTo-Json -Compress`
const deadline = Date.now() + 120_000
let processes = []

try {
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', query], { windowsHide: true })
    const output = stdout.trim()
    if (!output) continue
    const parsed = JSON.parse(output)
    processes = Array.isArray(parsed) ? parsed : [parsed]
    if (processes.some((item) => item.title?.includes('SparkCue'))) break
  }

  const windows = processes.filter((item) => item.title)
  if (!processes.length || !windows.length) throw new Error(`便携版未在 120 秒内创建 SparkCue 主窗口：${JSON.stringify(processes)}`)
  const result = {
    passed: true,
    generatedAt: new Date().toISOString(),
    executable,
    processCount: processes.length,
    windowTitles: windows.map((item) => item.title),
    scope: 'Isolated portable main-window startup only; not cloud, physical ASR or full business acceptance.'
  }
  const report = path.join(projectDir, 'work', 'p0', 'final', 'candidate-portable-startup.json')
  await mkdir(path.dirname(report), { recursive: true })
  await writeFile(report, JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result, null, 2))
} finally {
  for (const item of processes) {
    try { process.kill(item.processId, 'SIGKILL') } catch { /* already closed */ }
  }
  try { process.kill(launcher.pid, 'SIGKILL') } catch { /* launcher already closed */ }
  await new Promise((resolve) => setTimeout(resolve, 1_000))
  await rm(profile, { recursive: true, force: true }).catch(() => undefined)
}
