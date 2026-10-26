import { appendFile, mkdir, open, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
export const PREPARATION_EVALUATION_LIMITS = { model: 60, search: 20 } as const
interface Receipt { type: 'request'; id: string; kind: 'model' | 'search'; at: number; ordinal: number }
const header = { type: 'authorization', campaign: 'sparkcue-0.5.19', modelLimit: 60, searchLimit: 20 }
const reservations = new Map<string, Promise<void>>()
async function readLedger(file: string): Promise<{ usage: { model: number; search: number }; limits: { model: number; search: number } }> {
  let content: string; try { content = await readFile(file, 'utf8') } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { usage: { model: 0, search: 0 }, limits: { ...PREPARATION_EVALUATION_LIMITS } }; throw e }
  if (!content.endsWith('\n')) throw new Error('0.5.19验收账本不完整，停止真实请求。')
  const rows = content.trimEnd().split('\n').map((line) => JSON.parse(line))
  if (JSON.stringify(rows[0]) !== JSON.stringify(header)) throw new Error('0.5.19验收授权不匹配，停止真实请求。')
  const usage = { model: 0, search: 0 }, limits = { ...PREPARATION_EVALUATION_LIMITS } as { model: number; search: number }, ids = new Set<string>()
  for (const row of rows.slice(1)) {
    if (row.type === 'authorization-extension') {
      const first = limits.model === 60 && row.campaign === 'sparkcue-0.5.19-followup' && row.additionalModelLimit === 60
      const recovery = limits.model === 120 && row.campaign === 'sparkcue-0.5.19-balance-recovery' && row.additionalModelLimit === 30
      const targeted = limits.model === 150 && row.campaign === 'sparkcue-0.5.19-targeted-balance-retry' && row.additionalModelLimit === 6
      if ((!first && !recovery && !targeted) || row.additionalSearchLimit !== 0 || !Number.isFinite(row.at)) throw new Error('0.5.19追加验收授权无效，停止请求。')
      limits.model += row.additionalModelLimit; continue
    }
    if (row.type !== 'request' || !['model', 'search'].includes(row.kind) || ids.has(row.id) || row.ordinal !== usage[(row as Receipt).kind] + 1) throw new Error('0.5.19验收账本次序异常，不能重置次数。')
    usage[(row as Receipt).kind]++; ids.add(row.id)
    if (usage[(row as Receipt).kind] > limits[(row as Receipt).kind]) throw new Error('0.5.19验收账本超过当时授权。')
  }
  return { usage, limits }
}
export async function preparationEvaluationUsage(file: string): Promise<{ model: number; search: number }> { return (await readLedger(file)).usage }
/** QA only. Normal user requests are never subject to the acceptance budget. */
export async function reservePreparationEvaluationRequest(url: string): Promise<void> {
  const file = process.env.SPARKCUE_0519_QA_LEDGER
  if (!file) return
  const endpoint = new URL(url)
  if (['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) return
  if (!path.isAbsolute(file)) throw new Error('验收账本必须使用绝对路径。')
  const previous = reservations.get(file) ?? Promise.resolve()
  const job = previous.catch(() => undefined).then(() => reserve(file, endpoint))
  reservations.set(file, job)
  try { await job } finally { if (reservations.get(file) === job) reservations.delete(file) }
}
async function reserve(file: string, endpoint: URL): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const lock = `${file}.lock`, deadline = Date.now() + 10000
  let handle: Awaited<ReturnType<typeof open>> | undefined
  while (!handle) { try { handle = await open(lock, 'wx') } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || Date.now() > deadline) throw new Error('验收账本正被占用，停止本次请求。'); await new Promise((resolve) => setTimeout(resolve, 25)) } }
  try {
    try { const initial = await open(file, 'wx'); await initial.writeFile(`${JSON.stringify(header)}\n`); await initial.close() } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
    const kind = endpoint.hostname === 'api.deepseek.com' && endpoint.pathname === '/v1/tools/search' ? 'search' : 'model'
    const { usage, limits } = await readLedger(file)
    if (usage[kind] >= limits[kind]) throw new Error(`0.5.19真实${kind === 'search' ? '搜索' : '模型'}验收已达到授权上限${limits[kind]}次，停止新增请求。`)
    await appendFile(file, `${JSON.stringify({ type: 'request', id: randomUUID(), kind, at: Date.now(), ordinal: usage[kind] + 1 })}\n`)
  } finally { await handle.close(); await unlink(lock) }
}
