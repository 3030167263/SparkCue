import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'

const execFileAsync = promisify(execFile)
const projectDir = path.resolve(import.meta.dirname, '..')
const version = JSON.parse(await readFile(path.join(projectDir, 'package.json'), 'utf8')).version
const executable = path.resolve(process.env.PORTABLE_EXECUTABLE?.trim() || path.join(projectDir, 'dist', `SparkCue ${version}.exe`))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-portable-smoke-'))
const escapedProfile = profile.replaceAll("'", "''")
const launcher = spawn(executable, [`--user-data-dir=${profile}`], {
  cwd: projectDir,
  detached: true,
  windowsHide: true,
  // The application deliberately ignores --user-data-dir to keep its identity
  // stable. Use its explicit test override and isolate engine/cache paths too.
  env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile },
  stdio: 'ignore'
})
launcher.unref()

// MainWindowTitle ignores hidden top-level windows. The hidden background
// launcher must be checked by actual native HWND/title, not visible-window heuristics.
const query = `$OutputEncoding = [System.Text.UTF8Encoding]::new(); [Console]::OutputEncoding = $OutputEncoding;
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class SparkCueWindowProbe {
  public delegate bool Callback(IntPtr window, IntPtr parameter);
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr parameter);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  public static string Title(int processId) {
    string result = "";
    EnumWindows((window, parameter) => {
      uint owner; GetWindowThreadProcessId(window, out owner);
      if (owner == processId) { var text = new StringBuilder(512); GetWindowText(window, text, text.Capacity);
        if (text.ToString().Contains("SparkCue")) result = text.ToString(); }
      return true;
    }, IntPtr.Zero); return result;
  }
}
'@;
$items = @(Get-CimInstance Win32_Process -Filter "Name = 'SparkCue.exe'" | Where-Object { $_.CommandLine -like '*${escapedProfile}*' });
$result = @($items | ForEach-Object { [pscustomobject]@{ processId = $_.ProcessId; executablePath = $_.ExecutablePath; title = [SparkCueWindowProbe]::Title($_.ProcessId); commandLine = $_.CommandLine } }); $result | ConvertTo-Json -Compress`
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

  const windows = processes.filter((item) => item.title?.includes('SparkCue'))
  if (!processes.length || !windows.length) throw new Error(`便携版未在 120 秒内创建 SparkCue 主窗口：${JSON.stringify(processes)}`)
  const sha = (data) => createHash('sha256').update(data).digest('hex')
  const unpackedAsarSha256 = process.env.SPARKCUE_EXPECTED_ASAR_SHA256?.toLowerCase() || sha(await readFile(path.join(projectDir, 'dist/win-unpacked/resources/app.asar')))
  const portableAsarSha256 = sha(await readFile(path.join(path.dirname(windows[0].executablePath), 'resources/app.asar')))
  if (portableAsarSha256 !== unpackedAsarSha256) throw new Error('便携版解包后的 ASAR 与已验收展开包不同。')
  const result = {
    passed: true,
    generatedAt: new Date().toISOString(),
    executable,
    isolatedProfile: true,
    nativeWindowValidated: true,
    unpackedAsarSha256,
    portableAsarSha256,
    identicalPayloadValidated: true,
    windowVisibilityValidated: false,
    processCount: processes.length,
    windowTitles: windows.map((item) => item.title),
    scope: 'Isolated hidden-launch native HWND/title startup only; visible interaction covered by unpacked desktop checks, not cloud or physical ASR acceptance.'
  }
  const report = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.join(path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR), 'candidate-portable-startup.json') : path.join(projectDir, 'work', 'p0', 'final', 'candidate-portable-startup.json')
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
