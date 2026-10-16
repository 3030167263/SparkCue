import { copyFile, mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { atomicRenameWithRetry } from './atomicRename'

export type DurableWriteStage = 'after-temp-write' | 'before-rename' | 'after-rename'

export interface DurableNormalized<T> {
  value: T
  schemaVersion: number
  sourceVersion: number
  migrated: boolean
}

export interface DurableStoreFailure {
  code: 'parse-failed' | 'migration-failed' | 'validation-failed' | 'write-failed'
  message: string
  corruptPath?: string
}

export interface DurableBackupEntry {
  id: string
  createdAt: number
  fileName: string
  filePath: string
  schemaVersion: number
}

export interface DurableJsonStoreOptions<T> {
  filePath: string
  backupDirectory: string
  backupPrefix: string
  retainBackups?: number
  normalize(raw: unknown): DurableNormalized<T>
  serialize(value: T): string
  onWriteStage?: (stage: DurableWriteStage) => void | Promise<void>
  now?: () => number
  id?: () => string
}

export class DurableStoreError extends Error {
  readonly failure: DurableStoreFailure

  constructor(failure: DurableStoreFailure) {
    super(failure.message)
    this.name = 'DurableStoreError'
    this.failure = failure
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

export class DurableJsonStore<T> {
  private queue: Promise<void> = Promise.resolve()
  private lastFailure?: DurableStoreFailure
  private readonly retainBackups: number
  private readonly now: () => number
  private readonly id: () => string

  constructor(private readonly options: DurableJsonStoreOptions<T>) {
    this.retainBackups = Math.max(3, options.retainBackups ?? 3)
    this.now = options.now ?? Date.now
    this.id = options.id ?? randomUUID
  }

  async waitForIdle(): Promise<void> {
    await this.queue
  }

  failure(): DurableStoreFailure | undefined {
    return this.lastFailure
  }

  clearFailure(): void {
    this.lastFailure = undefined
  }

  async load(): Promise<DurableNormalized<T> | undefined> {
    await this.waitForIdle()
    let content: string
    try {
      content = await readFile(this.options.filePath, 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined
      throw await this.fail('validation-failed', `无法读取本地数据：${errorMessage(error)}`)
    }

    try {
      const raw = JSON.parse(content) as unknown
      const normalized = this.options.normalize(raw)
      this.lastFailure = undefined
      return normalized
    } catch (error) {
      const code = error instanceof SyntaxError ? 'parse-failed' : 'migration-failed'
      throw await this.fail(code, `本地数据无法安全加载：${errorMessage(error)}`)
    }
  }

  async save(value: T, allowRecovery = false): Promise<void> {
    return this.enqueue(async () => {
      await mkdir(path.dirname(this.options.filePath), { recursive: true })
      await mkdir(this.options.backupDirectory, { recursive: true })
      const current = await this.readCurrentForBackup(allowRecovery)
      if (current) await this.createBackup(current.content, current.schemaVersion)
      try {
        await this.atomicWrite(this.options.filePath, this.options.serialize(value))
        await this.pruneBackups()
        this.lastFailure = undefined
      } catch (error) {
        const failure: DurableStoreFailure = {
          code: 'write-failed',
          message: `本地数据保存失败：${errorMessage(error)}`
        }
        this.lastFailure = failure
        throw new DurableStoreError(failure)
      }
    })
  }

  async listBackups(): Promise<DurableBackupEntry[]> {
    await this.waitForIdle()
    let names: string[]
    try {
      names = await readdir(this.options.backupDirectory)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    }
    const entries: DurableBackupEntry[] = []
    for (const name of names) {
      if (!name.startsWith(`${this.options.backupPrefix}.`) || !name.endsWith('.json')) continue
      const filePath = path.join(this.options.backupDirectory, name)
      try {
        const normalized = this.options.normalize(JSON.parse(await readFile(filePath, 'utf8')) as unknown)
        const info = await stat(filePath)
        entries.push({
          id: name,
          createdAt: info.mtimeMs,
          fileName: name,
          filePath,
          schemaVersion: normalized.schemaVersion
        })
      } catch {
        // Invalid backup files are deliberately ignored but kept for manual
        // inspection. A valid backup is never deleted because another file is bad.
      }
    }
    return entries.sort((left, right) => right.createdAt - left.createdAt)
  }

  async restoreLatest(): Promise<T> {
    return this.enqueue(async () => {
      const backups = await this.listBackupsWithoutQueue()
      for (const backup of backups) {
        try {
          const normalized = this.options.normalize(JSON.parse(await readFile(backup.filePath, 'utf8')) as unknown)
          await this.atomicWrite(this.options.filePath, this.options.serialize(normalized.value))
          this.lastFailure = undefined
          return normalized.value
        } catch {
          // Continue to the next independently validated rolling backup.
        }
      }
      throw new DurableStoreError({
        code: 'validation-failed',
        message: '没有找到可恢复的完整本地备份。'
      })
    })
  }

  async clearBackups(): Promise<void> {
    return this.enqueue(async () => {
      await rm(this.options.backupDirectory, { recursive: true, force: true })
    })
  }

  async copyCorruptFile(destination: string, transform?: (content: string) => string): Promise<void> {
    await this.waitForIdle()
    const source = this.lastFailure?.corruptPath
    if (!source) throw new Error('当前没有可导出的损坏数据副本。')
    if (transform) await writeFile(destination, transform(await readFile(source, 'utf8')), 'utf8')
    else await copyFile(source, destination)
  }

  private enqueue<R>(work: () => Promise<R>): Promise<R> {
    const result = this.queue.then(work, work)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }

  private async readCurrentForBackup(allowRecovery: boolean): Promise<{ content: string; schemaVersion: number } | undefined> {
    let content: string
    try {
      content = await readFile(this.options.filePath, 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined
      throw error
    }
    try {
      const normalized = this.options.normalize(JSON.parse(content) as unknown)
      return { content, schemaVersion: normalized.schemaVersion }
    } catch (error) {
      if (allowRecovery) return undefined
      throw await this.fail(error instanceof SyntaxError ? 'parse-failed' : 'migration-failed', `现有本地数据异常，已停止覆盖：${errorMessage(error)}`)
    }
  }

  private async createBackup(content: string, schemaVersion: number): Promise<void> {
    const fileName = `${this.options.backupPrefix}.${this.now()}.${this.id()}.json`
    const filePath = path.join(this.options.backupDirectory, fileName)
    await this.atomicWrite(filePath, content, false)
    void schemaVersion
  }

  private async listBackupsWithoutQueue(): Promise<DurableBackupEntry[]> {
    let names: string[]
    try {
      names = await readdir(this.options.backupDirectory)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    }
    const entries: DurableBackupEntry[] = []
    for (const name of names) {
      if (!name.startsWith(`${this.options.backupPrefix}.`) || !name.endsWith('.json')) continue
      const filePath = path.join(this.options.backupDirectory, name)
      try {
        const normalized = this.options.normalize(JSON.parse(await readFile(filePath, 'utf8')) as unknown)
        const info = await stat(filePath)
        entries.push({ id: name, createdAt: info.mtimeMs, fileName: name, filePath, schemaVersion: normalized.schemaVersion })
      } catch {
        // Ignore invalid candidates.
      }
    }
    return entries.sort((left, right) => right.createdAt - left.createdAt)
  }

  private async pruneBackups(): Promise<void> {
    const entries = await this.listBackupsWithoutQueue()
    await Promise.all(entries.slice(this.retainBackups).map((entry) => rm(entry.filePath, { force: true })))
  }

  private async atomicWrite(filePath: string, content: string, notify = true): Promise<void> {
    await mkdir(path.dirname(filePath), { recursive: true })
    const temporary = `${filePath}.${process.pid}.${this.id()}.tmp`
    const handle = await open(temporary, 'wx')
    try {
      await handle.writeFile(content, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    try {
      if (notify) await this.options.onWriteStage?.('after-temp-write')
      if (notify) await this.options.onWriteStage?.('before-rename')
      await atomicRenameWithRetry(temporary, filePath)
      if (notify) await this.options.onWriteStage?.('after-rename')
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
  }

  private async fail(code: DurableStoreFailure['code'], message: string): Promise<DurableStoreError> {
    const timestamp = new Date(this.now()).toISOString().replace(/[:.]/gu, '-')
    const corruptPath = `${this.options.filePath}.corrupt-${timestamp}-${this.id()}.json`
    let preservedPath: string | undefined
    try {
      await copyFile(this.options.filePath, corruptPath)
      preservedPath = corruptPath
    } catch {
      // The original file remains untouched even if the extra recovery copy
      // cannot be created, so callers must still stop all automatic writes.
    }
    const failure: DurableStoreFailure = { code, message, corruptPath: preservedPath }
    this.lastFailure = failure
    return new DurableStoreError(failure)
  }
}
