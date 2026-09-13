import { app } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, appendFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { OcrStatus } from '../../shared/types'

const PROTOCOL_PREFIX = 'OCR_JSON:'

export interface OcrPageResult {
  page: number
  text?: string
  confidence?: number
  error?: string
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

export class OcrManager {
  private statusValue: OcrStatus = {
    state: 'not-ready',
    installed: false,
    message: '尚未准备本地 PaddleOCR 组件',
    updatedAt: Date.now()
  }

  constructor(private readonly emitStatus: (status: OcrStatus) => void) {}

  async status(): Promise<OcrStatus> {
    const installed = await this.isInstalled()
    return this.update({
      state: installed ? 'ready' : 'not-ready',
      installed,
      message: installed ? '本地 PaddleOCR 已准备完成' : '尚未准备本地 PaddleOCR 组件'
    })
  }

  async prepare(update = false): Promise<OcrStatus> {
    this.update({
      state: 'preparing',
      installed: await this.isInstalled(),
      message: update ? '正在更新并验证本地 OCR…' : '正在安装并准备本地 OCR…'
    })
    await mkdir(this.runtimeRoot(), { recursive: true })
    const args = [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.prepareScript(),
      '-RuntimeDirectory', this.runtimeRoot(), '-PrepareOnly'
    ]
    if (update) args.push('-Update')
    try {
      const output = await this.runProcess('powershell.exe', args)
      if (!(await this.isInstalled())) throw new Error(`OCR 准备完成但运行文件缺失。${output.slice(-500)}`)
      return this.update({ state: 'ready', installed: true, message: '本地 PaddleOCR 和轻量模型已准备完成' })
    } catch (error) {
      const message = error instanceof Error ? error.message : '本地 OCR 准备失败'
      this.update({ state: 'error', installed: await this.isInstalled(), message })
      throw error
    }
  }

  async recognize(
    inputPath: string,
    pages: number[],
    onPage?: (result: OcrPageResult, current: number, total: number) => void
  ): Promise<OcrPageResult[]> {
    if (!(await this.isInstalled())) throw new Error('本地 OCR 尚未准备，请先在资料库点击“准备本地 OCR”')
    if (!pages.length) return []
    await mkdir(this.runtimeRoot(), { recursive: true })
    const child = spawn(this.pythonExecutable(), [
      this.workerScript(), '--input', inputPath, '--pages', pages.join(',')
    ], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    })
    const results: OcrPageResult[] = []
    let output = ''
    let fatalMessage = ''
    const stdout = createInterface({ input: child.stdout })
    stdout.on('line', (line) => {
      const marker = line.indexOf(PROTOCOL_PREFIX)
      if (marker < 0) {
        void this.writeLog(`${line}\n`)
        return
      }
      try {
        const payload = JSON.parse(line.slice(marker + PROTOCOL_PREFIX.length)) as Record<string, unknown>
        const type = String(payload.type ?? '')
        if (type === 'fatal') {
          fatalMessage = String(payload.message ?? 'PaddleOCR 运行失败')
          return
        }
        if (type !== 'page-result' && type !== 'page-error') return
        const result: OcrPageResult = {
          page: Number(payload.page),
          ...(type === 'page-result'
            ? { text: String(payload.text ?? ''), confidence: Number(payload.confidence ?? 0) }
            : { error: String(payload.message ?? '该页 OCR 失败') })
        }
        results.push(result)
        onPage?.(result, Number(payload.current ?? results.length), Number(payload.total ?? pages.length))
      } catch {
        void this.writeLog(`Malformed OCR protocol line: ${line}\n`)
      }
    })
    child.stderr.on('data', (chunk) => {
      const text = String(chunk)
      output = `${output}${text}`.slice(-20_000)
      void this.writeLog(text)
    })
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (code) => {
        stdout.close()
        if (code === 0 && !fatalMessage) resolve()
        else reject(new Error(fatalMessage || output.trim().slice(-1000) || `OCR 进程退出，代码 ${code ?? '未知'}`))
      })
    })
    return results.sort((left, right) => left.page - right.page)
  }

  private update(patch: Omit<OcrStatus, 'updatedAt'>): OcrStatus {
    this.statusValue = { ...patch, updatedAt: Date.now() }
    this.emitStatus(this.statusValue)
    return this.statusValue
  }

  private runtimeRoot(): string {
    return path.join(app.getPath('appData'), 'InterviewCopilot', 'engines', 'ocr')
  }

  private pythonExecutable(): string {
    return path.join(this.runtimeRoot(), 'ocr-venv', 'Scripts', 'python.exe')
  }

  private dependencyMarker(): string {
    return path.join(this.runtimeRoot(), 'ocr-venv', '.dependencies-ready')
  }

  private scriptsRoot(): string {
    return app.isPackaged ? path.join(process.resourcesPath, 'scripts') : path.join(app.getAppPath(), 'scripts')
  }

  private prepareScript(): string {
    return path.join(this.scriptsRoot(), 'prepare-ocr.ps1')
  }

  private workerScript(): string {
    return path.join(this.scriptsRoot(), 'ocr-worker.py')
  }

  private logPath(): string {
    return path.join(this.runtimeRoot(), 'ocr.log')
  }

  private async isInstalled(): Promise<boolean> {
    if (!(await exists(this.pythonExecutable())) || !(await exists(this.dependencyMarker()))) return false
    try {
      const requirementsHash = createHash('sha256').update(await readFile(path.join(this.scriptsRoot(), 'ocr-requirements.txt'))).digest('hex').toUpperCase()
      const workerHash = createHash('sha256').update(await readFile(this.workerScript())).digest('hex').toUpperCase()
      const expected = `${requirementsHash}-${workerHash}-paddlepaddle-3.3.0`
      return (await readFile(this.dependencyMarker(), 'utf8')).trim() === expected
    } catch {
      return false
    }
  }

  private async writeLog(content: string): Promise<void> {
    await appendFile(this.logPath(), content).catch(() => undefined)
  }

  private runProcess(command: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
      })
      let output = ''
      const collect = (chunk: Buffer): void => {
        const text = String(chunk)
        output = `${output}${text}`.slice(-30_000)
        void this.writeLog(text)
      }
      child.stdout.on('data', collect)
      child.stderr.on('data', collect)
      child.once('error', reject)
      child.once('exit', (code) => code === 0 ? resolve(output) : reject(new Error(output.trim().slice(-1500) || `命令退出，代码 ${code ?? '未知'}`)))
    })
  }
}
