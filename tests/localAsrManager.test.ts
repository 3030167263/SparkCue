import type { AddressInfo } from 'node:net'
import { createServer, type Server } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'

vi.mock('electron', () => ({
  app: {
    getPath: () => 'C:\\interview-copilot-test-appdata',
    getAppPath: () => process.cwd(),
    isPackaged: false
  }
}))

import { LocalAsrManager, localAsrRuntimeDirectory, localAsrProgressFromOutput, parseLocalAsrEndpoint, runtimeSourceNeedsSync, summarizeLocalAsrFailure } from '../src/main/services/localAsrManager'
import type { LocalAsrStatus } from '../src/shared/types'

describe('local FunASR lifecycle manager', () => {
  it.runIf(process.platform === 'win32')('loads each PowerShell edition standard modules without inheriting another edition module path', async () => {
    const manager = new LocalAsrManager(() => {}) as unknown as { runProcess(command: string, args: string[], timeout: number): Promise<string> }
    vi.stubEnv('PSModulePath', 'C:\\unavailable-powershell-edition')
    try {
      for (const shell of ['pwsh.exe', 'powershell.exe']) {
        const result = await manager.runProcess(shell, ['-NoProfile', '-Command', '(Get-FileHash -LiteralPath scripts/funasr-requirements.txt -Algorithm SHA256).Hash'], 15000)
        expect(result.trim()).toMatch(/^[a-f0-9]{64}$/i)
      }
    } finally { vi.unstubAllEnvs() }
  })
  it('keeps the existing CPU runtime separate from the new GPU runtime', () => {
    const cpu = localAsrRuntimeDirectory('C:\\fixture', 'cpu')
    const gpu = localAsrRuntimeDirectory('C:\\fixture', 'gpu')
    expect(cpu).toMatch(/engines[\\/]funasr$/)
    expect(gpu).toMatch(/engines[\\/]funasr-gpu$/)
    expect(cpu).not.toBe(gpu)
  })
  let websocketServer: WebSocketServer | undefined
  let tcpServer: Server | undefined

  afterEach(async () => {
    if (websocketServer) {
      for (const client of websocketServer.clients) client.terminate()
      await new Promise<void>((resolve) => websocketServer?.close(() => resolve()))
    }
    if (tcpServer) await new Promise<void>((resolve) => tcpServer?.close(() => resolve()))
    websocketServer = undefined
    tcpServer = undefined
  })

  it('only permits loopback WebSocket endpoints for automatic management', () => {
    expect(parseLocalAsrEndpoint('ws://localhost:10095')).toEqual({ host: '127.0.0.1', port: 10095 })
    expect(parseLocalAsrEndpoint('ws://127.0.0.1:9000/path')).toEqual({ host: '127.0.0.1', port: 9000 })
    expect(() => parseLocalAsrEndpoint('wss://asr.example.com')).toThrow(/本机/)
    expect(() => parseLocalAsrEndpoint('https://127.0.0.1:10095')).toThrow(/ws:\/\//)
  })

  it('turns a torch audio loader traceback into an actionable repair message', () => {
    expect(summarizeLocalAsrFailure('OSError: Could not load this library: C:\\runtime\\torchaudio\\lib\\libtorchaudio.pyd')).toContain('PyTorch 与 torchaudio 不匹配')
  })

  it('synchronizes a bundled realtime server only when its source changed', () => {
    expect(runtimeSourceNeedsSync('revision-2', 'revision-1')).toBe(true)
    expect(runtimeSourceNeedsSync('revision-2', undefined)).toBe(true)
    expect(runtimeSourceNeedsSync('revision-2', 'revision-2')).toBe(false)
  })

  it('maps explicit runtime output to truthful prepare and start phases', () => {
    expect(localAsrProgressFromOutput('Installing the matched PyTorch and torchaudio build (2.11.0)...', 'prepare')).toEqual({ phase: 'installing-pytorch', current: 3, total: 6 })
    expect(localAsrProgressFromOutput('Downloading and validating the selected FunASR models...', 'prepare')).toEqual({ phase: 'preparing-models', current: 5, total: 6 })
    expect(localAsrProgressFromOutput('Loading FunASR streaming model...', 'start')).toEqual({ phase: 'loading-models', current: 2, total: 3 })
    expect(localAsrProgressFromOutput('FunASR WebSocket ready at ws://127.0.0.1:10095', 'start')).toEqual({ phase: 'complete', current: 3, total: 3 })
    expect(localAsrProgressFromOutput('Stage: preparing isolated Python environment...\nInstalling or repairing the FunASR runtime dependencies...', 'prepare')).toEqual({ phase: 'installing-dependencies', current: 2, total: 6 })
  })

  it('distinguishes a healthy external WebSocket service from a port conflict', async () => {
    const events: LocalAsrStatus[] = []
    const manager = new LocalAsrManager((status) => events.push(status))

    websocketServer = new WebSocketServer({
      port: 0,
      handleProtocols: (protocols) => protocols.has('binary') ? 'binary' : false
    })
    await new Promise<void>((resolve) => websocketServer?.once('listening', () => resolve()))
    const websocketPort = (websocketServer.address() as AddressInfo).port
    const healthy = await manager.status(`ws://127.0.0.1:${websocketPort}`, 'cpu')
    expect(healthy).toMatchObject({ state: 'running', managed: false, device: 'cpu' })
    expect(healthy.message).toMatch(/外部 FunASR/)

    for (const client of websocketServer.clients) client.terminate()
    await new Promise<void>((resolve) => websocketServer?.close(() => resolve()))
    websocketServer = undefined
    tcpServer = createServer((socket) => socket.destroy())
    await new Promise<void>((resolve) => tcpServer?.listen(0, '127.0.0.1', () => resolve()))
    const tcpPort = (tcpServer.address() as AddressInfo).port
    const conflict = await manager.status(`ws://127.0.0.1:${tcpPort}`, 'cpu')
    expect(conflict).toMatchObject({ state: 'port-conflict', managed: false })
    expect(events.at(-1)?.state).toBe('port-conflict')
  })

  it('prewarms an already available service without spawning a second local runtime', async () => {
    websocketServer = new WebSocketServer({
      port: 0,
      handleProtocols: (protocols) => protocols.has('binary') ? 'binary' : false
    })
    await new Promise<void>((resolve) => websocketServer?.once('listening', () => resolve()))
    const port = (websocketServer.address() as AddressInfo).port
    const manager = new LocalAsrManager(() => undefined)

    await expect(manager.prewarm({ endpoint: `ws://127.0.0.1:${port}`, device: 'cpu', autoRestart: true }))
      .resolves.toMatchObject({ state: 'running', managed: false })
  })

  it('keeps the active preparation snapshot when the settings page re-subscribes', async () => {
    const manager = new LocalAsrManager(() => undefined)
    const internals = manager as unknown as {
      prepareTask?: Promise<LocalAsrStatus>
      statusValue: LocalAsrStatus
    }
    const activeStatus: LocalAsrStatus = {
      state: 'starting', installed: false, managed: false,
      endpoint: 'ws://127.0.0.1:10095', device: 'gpu',
      message: '正在安装匹配的 PyTorch 与 torchaudio（3/6）…',
      progress: { phase: 'installing-pytorch', current: 3, total: 6 }, updatedAt: 123
    }
    internals.statusValue = activeStatus
    internals.prepareTask = new Promise<LocalAsrStatus>(() => undefined)

    await expect(manager.status('ws://127.0.0.1:10095', 'gpu')).resolves.toEqual(activeStatus)
  })

  it('reuses an in-flight preparation instead of starting a second installer', async () => {
    const manager = new LocalAsrManager(() => undefined)
    const internals = manager as unknown as { prepareTask?: Promise<LocalAsrStatus> }
    const activeStatus: LocalAsrStatus = {
      state: 'starting', installed: false, managed: false,
      endpoint: 'ws://127.0.0.1:10095', device: 'gpu',
      message: '正在安装匹配的 PyTorch 与 torchaudio（3/6）…',
      progress: { phase: 'installing-pytorch', current: 3, total: 6 }, updatedAt: 123
    }
    internals.prepareTask = Promise.resolve(activeStatus)

    await expect(manager.prepare({ endpoint: 'ws://127.0.0.1:10095', device: 'gpu' })).resolves.toEqual(activeStatus)
  })

  it('does not relabel or repair a live CPU process when GPU is selected in settings', async () => {
    const manager = new LocalAsrManager(() => undefined)
    const internals = manager as unknown as { child: { exitCode: null }; currentDevice: string; currentEndpoint: string; statusValue: LocalAsrStatus }
    internals.child = { exitCode: null }
    internals.currentDevice = 'cpu'
    internals.currentEndpoint = 'ws://127.0.0.1:10095'
    internals.statusValue = { state: 'running', installed: true, managed: true, device: 'cpu', endpoint: internals.currentEndpoint, message: 'CPU 服务运行中', updatedAt: 1 }
    await expect(manager.status(internals.currentEndpoint, 'gpu')).resolves.toMatchObject({ device: 'cpu', message: expect.stringContaining('先停止') })
    await expect(manager.check({ endpoint: internals.currentEndpoint, device: 'gpu' })).resolves.toMatchObject({ device: 'cpu' })
    await expect(manager.prepare({ endpoint: internals.currentEndpoint, device: 'gpu' })).resolves.toMatchObject({ device: 'cpu', message: expect.stringContaining('先停止') })
    expect(internals.currentDevice).toBe('cpu')
  })
  it('does not spawn after stop is pressed during asynchronous startup checks', async () => {
    const manager = new LocalAsrManager(() => undefined)
    const internals = manager as unknown as { isInstalled(): Promise<boolean>; syncBundledServerScript(): Promise<boolean>; runtimeIssue(): Promise<undefined> }
    let release!: () => void, checked!: () => void
    const entered = new Promise<void>((resolve) => { checked = resolve })
    vi.spyOn(internals, 'isInstalled').mockResolvedValue(true)
    vi.spyOn(internals, 'syncBundledServerScript').mockResolvedValue(false)
    vi.spyOn(internals, 'runtimeIssue').mockImplementation(() => { checked(); return new Promise((resolve) => { release = () => resolve(undefined) }) })
    const starting = manager.start({ endpoint: 'ws://127.0.0.1:9', device: 'cpu', autoRestart: false })
    await entered
    await expect(manager.stop()).resolves.toMatchObject({ state: 'stopped', managed: false })
    release()
    await expect(starting).resolves.toMatchObject({ state: 'stopped', managed: false })
  })
})
