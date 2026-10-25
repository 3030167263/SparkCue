import { app } from 'electron'
import { access, appendFile, copyFile, mkdir, readFile } from 'node:fs/promises'
import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import WebSocket from 'ws'
import type { LocalAsrDevice, LocalAsrProgress, LocalAsrStatus } from '../../shared/types'

interface LocalEndpoint {
  host: string
  port: number
}

type LocalAsrFlow = 'prepare' | 'start'

/**
 * The bundled server is deliberately copied into AppData so Python can run it
 * outside the ASAR archive. Keep the revision visible and synchronise it
 * before a managed launch; otherwise a previously installed runtime can keep
 * an old VAD threshold and streaming implementation forever.
 */
export const LOCAL_ASR_RUNTIME_REVISION = '2026-10-25-voiceprint-cancel-v4'

export function localAsrRuntimeDirectory(appData: string, device: LocalAsrDevice): string {
  return path.join(appData, 'InterviewCopilot', 'engines', device === 'gpu' ? 'funasr-gpu' : 'funasr')
}

export function runtimeSourceNeedsSync(bundledSource: string, installedSource: string | undefined): boolean {
  return !installedSource || bundledSource !== installedSource
}

function progress(phase: LocalAsrProgress['phase'], current: number, total: number): LocalAsrProgress {
  return { phase, current, total }
}

export function localAsrProgressFromOutput(value: string, flow: LocalAsrFlow): LocalAsrProgress | undefined {
  const output = value.toLowerCase()
  const matches: Array<{ index: number; progress: LocalAsrProgress }> = []
  const match = (needle: string, next: LocalAsrProgress): void => {
    const index = output.lastIndexOf(needle)
    if (index >= 0) matches.push({ index, progress: next })
  }
  if (flow === 'prepare') {
    match('preparing isolated python environment', progress('preparing-environment', 1, 6))
    match('creating an isolated python environment', progress('preparing-environment', 1, 6))
    match('installing or repairing the funasr runtime dependencies', progress('installing-dependencies', 2, 6))
    match('installing the matched pytorch and torchaudio build', progress('installing-pytorch', 3, 6))
    match('verifying funasr runtime imports', progress('verifying-runtime', 4, 6))
    match('checking selected gpu device', progress('verifying-runtime', 4, 6))
    match('downloading and validating the selected funasr models', progress('preparing-models', 5, 6))
    match('the funasr runtime is ready', progress('complete', 6, 6))
  } else {
    match('loading funasr streaming model', progress('loading-models', 2, 3))
    match('loading funasr final correction model', progress('loading-models', 2, 3))
    match('funasr models loaded', progress('loading-models', 3, 3))
    match('funasr websocket ready', progress('complete', 3, 3))
  }
  return matches.sort((left, right) => right.index - left.index)[0]?.progress
}

export function parseLocalAsrEndpoint(endpoint: string): LocalEndpoint {
  let parsed: URL
  try {
    parsed = new URL(endpoint)
  } catch {
    throw new Error('FunASR 地址不是有效的 WebSocket URL')
  }
  if (!['ws:', 'wss:'].includes(parsed.protocol)) throw new Error('FunASR 地址必须使用 ws:// 或 wss://')
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) throw new Error('自动管理仅支持本机 FunASR 地址')
  const port = Number(parsed.port || (parsed.protocol === 'wss:' ? 443 : 80))
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('FunASR 端口无效')
  return { host: parsed.hostname === 'localhost' ? '127.0.0.1' : parsed.hostname, port }
}

export function summarizeLocalAsrFailure(value: string): string {
  const message = value.replace(/\s+/gu, ' ').trim()
  if (/libtorchaudio|torchaudio/u.test(message) && /(?:could not load|filenotfounderror|oserror|dependency)/iu.test(message)) {
    return 'PyTorch 与 torchaudio 不匹配，或音频动态库无法加载'
  }
  if (/cuda.*(?:not available|unavailable)|no cuda/iu.test(message)) return '未检测到可用 CUDA'
  if (/no module named ['"]?funasr/iu.test(message)) return 'FunASR Python 包缺失'
  return message.slice(-260) || '本地运行环境检查失败'
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

async function probeWebSocket(endpoint: string, timeoutMs = 900): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new WebSocket(endpoint, 'binary', { handshakeTimeout: timeoutMs })
    let settled = false
    const finish = (value: boolean): void => {
      if (settled) return
      settled = true
      socket.removeAllListeners()
      if (socket.readyState === WebSocket.OPEN) socket.close(1000, 'health check')
      else socket.terminate()
      resolve(value)
    }
    const timer = setTimeout(() => finish(false), timeoutMs + 100)
    socket.once('open', () => {
      clearTimeout(timer)
      finish(true)
    })
    socket.once('error', () => {
      clearTimeout(timer)
      finish(false)
    })
  })
}

async function isPortOpen(host: string, port: number): Promise<boolean> {
  const net = await import('node:net')
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port })
    const finish = (value: boolean): void => {
      socket.removeAllListeners()
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(700)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

export class LocalAsrManager {
  private child?: ChildProcess
  private stopping = false
  private autoRestart = true
  private restartCount = 0
  /** A preparation is process-wide work. Keep one task alive when the settings view unmounts. */
  private prepareTask?: Promise<LocalAsrStatus>
  private startTask?: Promise<LocalAsrStatus>
  /** Startup prewarming includes component preparation and model-service loading. */
  private prewarmTask?: Promise<LocalAsrStatus>
  private outputBuffers: Record<LocalAsrFlow, string> = { prepare: '', start: '' }
  private currentEndpoint = 'ws://127.0.0.1:10095'
  private currentDevice: LocalAsrDevice = 'gpu'
  private statusValue: LocalAsrStatus = {
    state: 'not-ready',
    installed: false,
    managed: false,
    endpoint: this.currentEndpoint,
    device: this.currentDevice,
    message: '尚未准备本地 FunASR 组件',
    progress: progress('idle', 0, 0),
    updatedAt: Date.now()
  }

  constructor(private readonly emit: (status: LocalAsrStatus) => void) {}

  async status(endpoint = this.currentEndpoint, device = this.currentDevice): Promise<LocalAsrStatus> {
    // The renderer can leave and return to Settings while the PowerShell
    // installer is downloading PyTorch/models. Returning the live snapshot is
    // essential: probing the incomplete runtime here would otherwise replace
    // its progress with an incorrect “not ready” state.
    if (this.prepareTask) return this.statusValue
    if ((this.child?.exitCode === null || this.startTask) && (endpoint !== this.currentEndpoint || device !== this.currentDevice)) {
      return { ...this.statusValue, message: `${this.statusValue.message}。设备或地址已更改；请先停止当前服务，再按新设置启动。` }
    }
    this.currentEndpoint = endpoint
    this.currentDevice = device
    const { host, port } = parseLocalAsrEndpoint(endpoint)
    const installed = await this.isInstalled()
    if (await probeWebSocket(endpoint)) {
      return this.update({
        state: 'running',
        installed,
        managed: Boolean(this.child),
        endpoint,
        device,
        pid: this.child?.pid,
        message: this.child ? 'FunASR 已由 SparkCue 启动并通过健康检查' : '检测到外部 FunASR 服务正在运行',
        progress: progress('complete', 3, 3)
      })
    }
    if (await isPortOpen(host, port)) {
      return this.update({ state: 'port-conflict', installed, managed: false, endpoint, device, message: `端口 ${port} 已被其他程序占用`, progress: progress('error', 0, 0) })
    }
    if (this.child && this.child.exitCode === null) {
      return this.update({
        state: 'starting', installed, managed: true, endpoint, device, pid: this.child.pid,
        message: this.statusValue.state === 'starting' ? this.statusValue.message : 'FunASR 正在启动或首次下载模型',
        progress: this.statusValue.state === 'starting' ? this.statusValue.progress : progress('loading-models', 1, 3)
      })
    }
    return this.update({
      state: installed ? 'stopped' : 'not-ready',
      installed,
      managed: false,
      endpoint,
      device,
      message: installed ? 'FunASR 已准备，当前未运行' : '尚未准备本地 FunASR 组件',
      progress: progress('idle', 0, 0)
    })
  }

  async check(input: { endpoint: string; device: LocalAsrDevice }): Promise<LocalAsrStatus> {
    if (this.prepareTask) return this.status()
    if (this.child?.exitCode === null || this.startTask) return this.status(input.endpoint, input.device)
    input = { ...input, device: await this.resolvePerformanceDevice(input.device) }
    this.currentEndpoint = input.endpoint
    this.currentDevice = input.device
    const current = await this.status(input.endpoint, input.device)
    if (current.state === 'running') return current
    if (!current.installed) {
      return this.update({ ...current, state: 'not-ready', message: '快速检查完成：本地组件尚未准备，请点击“准备/修复组件”', progress: progress('complete', 3, 3) })
    }
    this.update({ state: 'starting', installed: true, managed: false, endpoint: input.endpoint, device: input.device, message: '快速检查：正在验证 Python 与 FunASR 依赖（2/3）…', progress: progress('checking-runtime', 2, 3) })
    const issue = await this.runtimeIssue(input.device, () => {
      this.update({ state: 'starting', installed: true, managed: false, endpoint: input.endpoint, device: input.device, message: '快速检查：正在验证所选运行设备（3/3）…', progress: progress('checking-device', 3, 3) })
    })
    if (issue) {
      return this.update({
        state: 'error', installed: true, managed: false, endpoint: input.endpoint, device: input.device,
        message: `运行环境异常：${issue}。请点击“准备/修复组件”。`, progress: progress('error', 3, 3)
      })
    }
    return this.update({
      state: 'ready', installed: true, managed: false, endpoint: input.endpoint, device: input.device,
      message: input.device === 'gpu' ? '快速检查完成：本地组件与 CUDA 检查通过，当前未运行' : '快速检查完成：本地组件检查通过，当前未运行',
      progress: progress('complete', 3, 3)
    })
  }

  async prepare(input: { endpoint: string; device: LocalAsrDevice; update?: boolean }): Promise<LocalAsrStatus> {
    if (this.prepareTask) return this.prepareTask
    if (this.child?.exitCode === null) return { ...this.statusValue, message: '请先停止当前 FunASR 服务，再准备或修复组件。当前服务保持运行。' }
    const task = this.prepareInternal(input)
    this.prepareTask = task
    try {
      return await task
    } finally {
      if (this.prepareTask === task) this.prepareTask = undefined
    }
  }

  /**
   * Start this as soon as a user enters the app with local FunASR selected.
   * It intentionally stays in the main process: changing pages must not pause
   * downloads or make the renderer wait before it becomes interactive.
   */
  async prewarm(input: { endpoint: string; device: LocalAsrDevice; autoRestart: boolean }): Promise<LocalAsrStatus> {
    if (this.prewarmTask) return this.prewarmTask
    const task = this.prewarmInternal(input)
    this.prewarmTask = task
    try {
      return await task
    } finally {
      if (this.prewarmTask === task) this.prewarmTask = undefined
    }
  }

  private async prewarmInternal(input: { endpoint: string; device: LocalAsrDevice; autoRestart: boolean }): Promise<LocalAsrStatus> {
    if (this.child?.exitCode === null || this.startTask) return this.status(input.endpoint, input.device)
    input = { ...input, device: await this.resolvePerformanceDevice(input.device) }
    this.currentEndpoint = input.endpoint
    this.currentDevice = input.device
    const current = await this.status(input.endpoint, input.device)
    if (current.state === 'running') return current
    if (!current.installed) {
      const prepared = await this.prepare({ endpoint: input.endpoint, device: input.device })
      if (prepared.state === 'error' || !prepared.installed) return prepared
    }
    this.update({
      state: 'starting', installed: true, managed: false, endpoint: input.endpoint, device: input.device,
      message: '正在后台预热 FunASR 本地模型，进入面试时可直接使用…', progress: progress('loading-models', 1, 3)
    })
    return this.startManaged(input)
  }

  private async prepareInternal(input: { endpoint: string; device: LocalAsrDevice; update?: boolean }): Promise<LocalAsrStatus> {
    input = { ...input, device: await this.resolvePerformanceDevice(input.device) }
    this.currentEndpoint = input.endpoint
    this.currentDevice = input.device
    parseLocalAsrEndpoint(input.endpoint)
    this.update({ state: 'starting', installed: await this.isInstalled(), managed: false, endpoint: input.endpoint, device: input.device, message: input.update ? '正在更新：准备隔离 Python 环境（1/6）…' : '正在准备：创建或复用隔离 Python 环境（1/6）…', progress: progress('preparing-environment', 1, 6) })
    await mkdir(this.runtimeRoot(), { recursive: true })
    const args = [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.prepareScript(),
      '-RuntimeDirectory', this.runtimeRoot(), '-Device', input.device, '-PrepareOnly'
    ]
    if (input.update) args.push('-Update')
    this.outputBuffers.prepare = ''
    let output = ''
    try {
      try {
        output = await this.runProcess('pwsh.exe', args, 0, (chunk) => this.updateProgressFromOutput(chunk, 'prepare'))
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
        // Windows without PowerShell 7 still has the built-in 5.1 runtime.
        output = await this.runProcess('powershell.exe', args, 0, (chunk) => this.updateProgressFromOutput(chunk, 'prepare'))
      }
    } catch (error) {
      const detail = summarizeLocalAsrFailure(error instanceof Error ? error.message : String(error))
      return this.update({ state: 'error', installed: await this.isInstalled(), managed: false, endpoint: input.endpoint, device: input.device, message: `FunASR 准备失败：${detail}`, progress: progress('error', 0, 6) })
    }
    if (!(await this.isInstalled())) {
      return this.update({ state: 'error', installed: false, managed: false, endpoint: input.endpoint, device: input.device, message: `FunASR 准备完成但运行文件缺失。${output.slice(-260)}`, progress: progress('error', 6, 6) })
    }
    return this.update({ state: 'ready', installed: true, managed: false, endpoint: input.endpoint, device: input.device, message: 'FunASR 运行环境已准备完成（6/6）', progress: progress('complete', 6, 6) })
  }

  async start(input: { endpoint: string; device: LocalAsrDevice; autoRestart: boolean }): Promise<LocalAsrStatus> {
    // Starting from LiveView during a background repair queues behind the
    // existing task instead of launching a second installer or making the
    // user reopen Settings after it completes.
    if (this.prewarmTask) {
      const warmed = await this.prewarmTask
      if (warmed.state === 'running' || warmed.state === 'error' || warmed.state === 'port-conflict') return warmed
    }
    if (this.prepareTask) await this.prepareTask
    this.restartCount = 0
    return this.startManaged({ ...input, device: await this.resolvePerformanceDevice(input.device) })
  }

  private async startManaged(
    input: { endpoint: string; device: LocalAsrDevice; autoRestart: boolean },
    repairAttempted = false
  ): Promise<LocalAsrStatus> {
    if (this.startTask) return this.startTask
    if (this.child?.exitCode === null) return this.status(input.endpoint, input.device)
    const task = this.startInternal(input, repairAttempted)
    this.startTask = task
    try { return await task } finally { if (this.startTask === task) this.startTask = undefined }
  }

  private async startInternal(
    input: { endpoint: string; device: LocalAsrDevice; autoRestart: boolean },
    repairAttempted: boolean
  ): Promise<LocalAsrStatus> {
    this.currentEndpoint = input.endpoint
    this.currentDevice = input.device
    this.autoRestart = input.autoRestart
    this.stopping = false
    if (await probeWebSocket(input.endpoint)) return this.status(input.endpoint, input.device)
    const { host, port } = parseLocalAsrEndpoint(input.endpoint)
    if (await isPortOpen(host, port)) {
      return this.update({ state: 'port-conflict', installed: await this.isInstalled(), managed: false, endpoint: input.endpoint, device: input.device, message: `端口 ${port} 已被其他程序占用，无法启动 FunASR`, progress: progress('error', 1, 3) })
    }
    if (!(await this.isInstalled())) {
      return this.update({ state: 'not-ready', installed: false, managed: false, endpoint: input.endpoint, device: input.device, message: '请先点击“准备/修复组件”完成首次安装', progress: progress('idle', 0, 0) })
    }
    if (this.child && this.child.exitCode === null) return this.status(input.endpoint, input.device)
    try {
      const synchronized = await this.syncBundledServerScript()
      if (synchronized) {
        this.update({
          state: 'starting', installed: true, managed: false, endpoint: input.endpoint, device: input.device,
          message: `已同步本地实时识别运行时（${LOCAL_ASR_RUNTIME_REVISION}），正在启动检查…`,
          progress: progress('checking-runtime', 1, 3)
        })
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return this.update({
        state: 'error', installed: true, managed: false, endpoint: input.endpoint, device: input.device,
        message: (error as NodeJS.ErrnoException)?.code === 'ENOENT'
          ? '当前程序的本地语音脚本缺失。请退出旧版便携包，再运行最新完整包；已安装的 CPU/GPU 环境和模型缓存保留。'
          : `无法同步本地实时识别运行时：${detail}`, progress: progress('error', 1, 3)
      })
    }
    this.update({ state: 'starting', installed: true, managed: false, endpoint: input.endpoint, device: input.device, message: '启动检查：正在验证本地运行环境（1/3）…', progress: progress('checking-runtime', 1, 3) })
    const issue = await this.runtimeIssue(input.device, () => {
      this.update({ state: 'starting', installed: true, managed: false, endpoint: input.endpoint, device: input.device, message: '启动检查：正在验证所选运行设备（2/3）…', progress: progress('checking-device', 2, 3) })
    })
    // A stop can arrive while dependency checks are still awaiting a process.
    // Do not install or spawn a new service after that explicit stop.
    if (this.stopping) return this.statusValue
    if (issue && !repairAttempted && !issue.includes('检查超过')) {
      // A prior runtime can retain CPU torch binaries while its package
      // metadata says CUDA. It then accepts `--device gpu` but decodes on
      // CPU, creating multi-second first partials. Repair before the service
      // starts so this cannot surface only during an interview.
      this.update({
        state: 'starting', installed: true, managed: false, endpoint: input.endpoint, device: input.device,
        message: `检测到本地运行时与所选设备不匹配（${issue}），正在自动修复…`, progress: progress('installing-pytorch', 3, 6)
      })
      const repaired = await this.prepare({ endpoint: input.endpoint, device: input.device, update: true })
      if (repaired.state === 'error' || !repaired.installed) return repaired
      return this.startInternal(input, true)
    }
    if (issue) {
      return this.update({ state: 'error', installed: true, managed: false, endpoint: input.endpoint, device: input.device, message: `运行环境异常：${issue}。请点击“准备/修复组件”。`, progress: progress('error', 2, 3) })
    }

    const child = spawn(this.pythonExecutable(), [
      this.serverScript(), '--host', host, '--port', String(port), '--device', input.device
    ], {
      cwd: path.dirname(this.serverScript()),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.child = child
    this.outputBuffers.start = ''
    this.attachChild(child)
    this.update({ state: 'starting', installed: true, managed: true, endpoint: input.endpoint, device: input.device, pid: child.pid, message: 'FunASR 正在加载本地模型（3/3）…首次运行可能需要下载模型', progress: progress('loading-models', 3, 3) })

    const deadline = Date.now() + 180_000
    let nextProgressAt = Date.now() + 15_000
    while (Date.now() < deadline && child.exitCode === null) {
      if (await probeWebSocket(input.endpoint, 700)) return this.status(input.endpoint, input.device)
      if (Date.now() >= nextProgressAt) {
        this.update({ state: 'starting', installed: true, managed: true, endpoint: input.endpoint, device: input.device, pid: child.pid, message: 'FunASR 仍在加载本地模型（3/3），请稍候…' , progress: progress('loading-models', 3, 3) })
        nextProgressAt = Date.now() + 15_000
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    if (child.exitCode !== null) return this.statusValue
    return this.status(input.endpoint, input.device)
  }

  async stop(): Promise<LocalAsrStatus> {
    this.stopping = true
    this.autoRestart = false
    const child = this.child
    this.child = undefined
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        let settled = false
        const finish = (): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(finish, 5000)
        child.once('exit', finish)
        child.kill()
      })
    }
    return this.update({ state: await this.isInstalled() ? 'stopped' : 'not-ready', installed: await this.isInstalled(), managed: false, endpoint: this.currentEndpoint, device: this.currentDevice, message: 'FunASR 已停止', progress: progress('idle', 0, 0) })
  }

  private attachChild(child: ChildProcess): void {
    const writeLog = (chunk: Buffer): void => {
      void appendFile(this.logPath(), chunk).catch(() => undefined)
      this.updateProgressFromOutput(String(chunk), 'start')
    }
    child.stdout?.on('data', writeLog)
    child.stderr?.on('data', writeLog)
    child.once('error', (error) => {
      this.update({ state: 'error', installed: true, managed: true, endpoint: this.currentEndpoint, device: this.currentDevice, message: `FunASR 启动失败：${error.message}`, progress: progress('error', 3, 3) })
    })
    child.once('exit', (code) => {
      if (this.child !== child) return
      this.child = undefined
      if (this.stopping) return
      if (this.autoRestart && this.restartCount < 3) {
        this.restartCount += 1
        this.update({ state: 'starting', installed: true, managed: false, endpoint: this.currentEndpoint, device: this.currentDevice, message: `FunASR 异常退出，正在进行第 ${this.restartCount} 次重启`, progress: progress('loading-models', 1, 3) })
        setTimeout(() => {
          void this.startManaged({ endpoint: this.currentEndpoint, device: this.currentDevice, autoRestart: true })
        }, 800 * this.restartCount)
        return
      }
      this.update({ state: 'error', installed: true, managed: false, endpoint: this.currentEndpoint, device: this.currentDevice, message: `FunASR 已退出（代码 ${code ?? '未知'}），详情见本地运行日志`, progress: progress('error', 3, 3) })
    })
  }

  private async cudaAvailable(): Promise<boolean> {
    try {
      const output = await this.runProcess(this.pythonExecutable(), ['-c', "import torch; print('yes' if torch.cuda.is_available() else 'no')"])
      return output.trim().endsWith('yes')
    } catch {
      return false
    }
  }

  /** An explicit CPU choice must remain available, including when GPU repair fails. */
  private async resolvePerformanceDevice(requested: LocalAsrDevice): Promise<LocalAsrDevice> {
    return requested
  }

  private async runtimeIssue(device: LocalAsrDevice, onCheckingDevice?: () => void): Promise<string | null> {
    try {
      await this.runProcess(this.pythonExecutable(), [
        '-c', 'import importlib.util; required = ["funasr", "kaldi_native_fbank", "modelscope", "numpy", "soundfile", "torch", "torchaudio", "websockets"]; missing = [name for name in required if importlib.util.find_spec(name) is None]; assert not missing, "Missing components: " + ", ".join(missing); import torch, torchaudio; print(torch.__version__); print(torchaudio.__version__)'
      ], 60_000)
      if (device === 'gpu') {
        onCheckingDevice?.()
        if (!(await this.cudaAvailable())) return 'GPU 模式要求的 CUDA PyTorch 未实际启用（当前会退回 CPU）'
      }
      return null
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      await appendFile(this.logPath(), `\n[preflight] ${detail}\n`).catch(() => undefined)
      return summarizeLocalAsrFailure(detail)
    }
  }

  private runProcess(command: string, args: string[], timeoutMs = 0, onOutput?: (chunk: string) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      const env = { ...process.env }
      // A shell started by another PowerShell edition can inherit incompatible
      // module paths. Let each edition construct its own standard module path.
      if (/(?:pwsh|powershell)(?:\.exe)?$/i.test(command)) delete env.PSModulePath
      const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env })
      let output = ''
      let settled = false
      const finish = (callback: () => void): void => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        callback()
      }
      const timer = timeoutMs > 0 ? setTimeout(() => {
        child.kill()
        finish(() => reject(new Error(`组件检查超过 ${Math.round(timeoutMs / 1000)} 秒，请点击“准备/修复组件”后重试`)))
      }, timeoutMs) : undefined
      child.stdout.on('data', (chunk) => { const value = String(chunk); output = `${output}${value}`.slice(-20_000); onOutput?.(value) })
      child.stderr.on('data', (chunk) => { const value = String(chunk); output = `${output}${value}`.slice(-20_000); onOutput?.(value) })
      child.once('error', (error) => finish(() => reject(error)))
      child.once('exit', (code) => finish(() => code === 0 ? resolve(output) : reject(new Error(output.trim() || `命令退出，代码 ${code ?? '未知'}`))))
    })
  }

  private updateProgressFromOutput(output: string, flow: LocalAsrFlow): void {
    this.outputBuffers[flow] = `${this.outputBuffers[flow]}${output}`.slice(-6_000)
    const next = localAsrProgressFromOutput(this.outputBuffers[flow], flow)
    if (!next) return
    const total = next.total
    const message = flow === 'prepare'
      ? next.phase === 'preparing-environment' ? '正在准备隔离 Python 环境（1/6）…'
        : next.phase === 'installing-dependencies' ? '正在安装 FunASR 依赖（2/6）…'
          : next.phase === 'installing-pytorch' ? '正在安装匹配的 PyTorch 与 torchaudio（3/6）…'
            : next.phase === 'verifying-runtime' ? '正在验证运行环境与设备（4/6）…'
              : next.phase === 'preparing-models' ? '正在下载并校验 FunASR 模型（5/6）…'
                : 'FunASR 运行环境已准备完成（6/6）'
      : next.phase === 'loading-models' ? `正在加载 FunASR 本地模型（${next.current}/${total}）…`
        : 'FunASR 服务已就绪（3/3）'
    this.update({
      state: next.phase === 'complete' && flow === 'start' ? 'starting' : 'starting',
      installed: true,
      managed: Boolean(this.child),
      endpoint: this.currentEndpoint,
      device: this.currentDevice,
      pid: this.child?.pid,
      message,
      progress: next
    })
  }

  private update(patch: Omit<LocalAsrStatus, 'updatedAt'>): LocalAsrStatus {
    this.statusValue = { ...patch, updatedAt: Date.now() }
    this.emit(this.statusValue)
    return this.statusValue
  }

  private runtimeRoot(): string {
    return localAsrRuntimeDirectory(app.getPath('appData'), this.currentDevice)
  }

  private pythonExecutable(): string {
    return path.join(this.runtimeRoot(), 'funasr-venv', 'Scripts', 'python.exe')
  }

  private serverScript(): string {
    return path.join(this.runtimeRoot(), 'server', 'funasr-server.py')
  }

  private bundledServerScript(): string {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'scripts', 'funasr-server.py')
      : path.join(app.getAppPath(), 'scripts', 'funasr-server.py')
  }

  /**
   * The installer synchronises this script, but a normal background prewarm
   * does not run the installer. Compare bytes and copy only when a packaged
   * update actually changed the server. We never replace an already running
   * external WebSocket service because startManaged returns before here.
   */
  private async syncBundledServerScript(): Promise<boolean> {
    const bundledPath = this.bundledServerScript()
    const runtimePath = this.serverScript()
    const bundledSource = await readFile(bundledPath, 'utf8')
    let installedSource: string | undefined
    try {
      installedSource = await readFile(runtimePath, 'utf8')
    } catch {
      installedSource = undefined
    }
    if (!runtimeSourceNeedsSync(bundledSource, installedSource)) return false
    await mkdir(path.dirname(runtimePath), { recursive: true })
    await copyFile(bundledPath, runtimePath)
    return true
  }

  private logPath(): string {
    return path.join(this.runtimeRoot(), 'funasr-service.log')
  }

  private prepareScript(): string {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'scripts', 'start-local-asr.ps1')
      : path.join(app.getAppPath(), 'scripts', 'start-local-asr.ps1')
  }

  private async isInstalled(): Promise<boolean> {
    return (await exists(this.pythonExecutable())) && (await exists(this.serverScript())) && (await exists(path.join(this.runtimeRoot(), 'funasr-venv', '.dependencies-ready')))
  }
}
