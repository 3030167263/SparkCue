import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

const HEADER = { type: 'campaign', id: 'sparkcue-0.5.20', modelLimit: 40, searchLimit: 0 }
const queues = new Map<string, Promise<void>>()

/** QA only. Each network request is recorded before transmission. Normal use is unlimited. */
export async function reservePreparationPracticeQaCall(endpoint: string): Promise<void> {
  const file = process.env.SPARKCUE_0520_QA_LEDGER
  if (!file) return
  const url = new URL(endpoint)
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol)) return
  if (!path.isAbsolute(file)) throw new Error('0.5.20验收账本必须使用绝对路径。')
  if (/\/(?:tools\/)?search(?:\/|$)/iu.test(url.pathname)) throw new Error('0.5.20验收不允许新增联网搜索。')
  const previous = queues.get(file) ?? Promise.resolve()
  const job = previous.catch(() => undefined).then(() => reserve(file))
  queues.set(file, job)
  try { await job } finally { if (queues.get(file) === job) queues.delete(file) }
}

async function reserve(file: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const lockPath = `${file}.lock`, deadline = Date.now() + 10000
  let lock: Awaited<ReturnType<typeof open>> | undefined
  while (!lock) {
    try { lock = await open(lockPath, 'wx', 0o600) }
    catch (error) { if (!['EEXIST', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '') || Date.now() >= deadline) throw new Error('0.5.20验收账本被占用，已停止请求。'); await new Promise((resolve) => setTimeout(resolve, 20)) }
  }
  try {
    let content: string
    try { content = await readFile(file, 'utf8') }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const initial = await open(file, 'wx', 0o600)
      try { await initial.writeFile(`${JSON.stringify(HEADER)}\n`); await initial.sync() } finally { await initial.close() }
      content = `${JSON.stringify(HEADER)}\n`
    }
    if (!content.endsWith('\n')) throw new Error('0.5.20验收账本不完整，已停止请求。')
    let rows: any[]
    try { rows = content.trimEnd().split('\n').map((line) => JSON.parse(line)) } catch { throw new Error('0.5.20验收账本无法解析，已停止请求。') }
    if (JSON.stringify(rows[0]) !== JSON.stringify(HEADER)) throw new Error('0.5.20验收账本不匹配，已停止请求。')
    let used = 0, limit = HEADER.modelLimit
    for (const row of rows.slice(1)) {
      if (row.type === 'authorization' && Number.isInteger(row.additionalModelCalls) && row.additionalModelCalls > 0 && typeof row.note === 'string' && row.note.trim() && row.id) limit += row.additionalModelCalls
      else if (row.type === 'request' && row.ordinal === used + 1 && row.id && used < limit) used++
      else throw new Error('0.5.20验收账本不匹配，已停止请求。')
      if (limit > 80) throw new Error('0.5.20授权超过本轮80次最高上限，已停止请求。')
    }
    if (used >= limit) throw new Error(`0.5.20真实模型验收已达到${limit}次上限，已停止请求。`)
    const handle = await open(file, 'a', 0o600)
    try { await handle.writeFile(`${JSON.stringify({ type: 'request', ordinal: used + 1, id: randomUUID(), at: Date.now() })}\n`); await handle.sync() } finally { await handle.close() }
  } finally { await lock.close(); await unlink(lockPath) }
}
