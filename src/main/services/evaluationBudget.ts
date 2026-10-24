import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ModelPurpose } from '../../shared/modelCatalog'

/** Release QA only. A single absolute path must be shared by every QA process
 * and isolated userData directory. Never apply a lifetime cap to normal usage. */
export const EVALUATION_CALL_LIMIT = 100
export const EVALUATION_CAMPAIGN = 'sparkcue-0.5.15-intent'
type Header = { type: 'campaign'; campaign: string; limit: number; createdAt: number }
type Reservation = { type: 'reserved'; id: string; ordinal: number; at: number; purpose: ModelPurpose | 'unscoped' }
type Outcome = { type: 'outcome'; id: string; at: number; result: 'response' | 'network-error'; httpStatus?: number }
type Extension = { type: 'authorization'; at: number; id: 'user-2026-10-24-plus60'; usedAtAuthorization: 96; additionalCalls: 60; limit: 156 }
type FactSupportExtension = { type: 'authorization'; at: number; id: 'user-2026-10-24-fact-support-plus160'; usedAtAuthorization: 156; additionalCalls: 160; limit: 316 }
type SourceQuoteExtension = { type: 'authorization'; at: number; id: 'user-2026-10-24-sourced-facts-plus100'; usedAtAuthorization: 284; additionalCalls: 100; limit: 416 }
type Event = Header | Reservation | Outcome | Extension | FactSupportExtension | SourceQuoteExtension
export interface EvaluationReceipt { ledgerPath: string; id: string; ordinal: number }

function parseLedger(content: string): Event[] {
  if (!content.endsWith('\n')) throw new Error('验收调用账本写入不完整，已阻止真实调用；请先核查账本，不能重置次数。')
  let events: Event[]
  try { events = content.trimEnd().split('\n').map((line) => JSON.parse(line) as Event) }
  catch { throw new Error('验收调用账本无法解析，已阻止真实调用。') }
  const header = events[0]
  if (header?.type !== 'campaign' || header.campaign !== EVALUATION_CAMPAIGN || header.limit !== EVALUATION_CALL_LIMIT) throw new Error('验收调用账本的任务或上限不匹配，已阻止真实调用。')
  const ids = new Set<string>()
  const finished = new Set<string>()
  let limit = EVALUATION_CALL_LIMIT
  let extended = false
  let factSupportExtended = false
  let sourceQuoteExtended = false
  for (const event of events.slice(1)) {
    if (event.type === 'campaign') throw new Error('验收调用账本不能重复建立任务。')
    if (!Number.isFinite(event.at) || event.at <= 0) throw new Error('验收调用账本时间无效。')
    if (event.type === 'authorization' && !extended && event.id === 'user-2026-10-24-plus60' && event.usedAtAuthorization === 96 && ids.size === 96 && event.additionalCalls === 60 && event.limit === 156) { limit = event.limit; extended = true }
    else if (event.type === 'authorization' && extended && !factSupportExtended && event.id === 'user-2026-10-24-fact-support-plus160' && event.usedAtAuthorization === 156 && ids.size === 156 && event.additionalCalls === 160 && event.limit === 316) { limit = event.limit; factSupportExtended = true }
    else if (event.type === 'authorization' && factSupportExtended && !sourceQuoteExtended && event.id === 'user-2026-10-24-sourced-facts-plus100' && event.usedAtAuthorization === 284 && ids.size === 284 && event.additionalCalls === 100 && event.limit === 416) { limit = event.limit; sourceQuoteExtended = true }
    else if (event.type === 'reserved' && typeof event.id === 'string' && event.id && !ids.has(event.id) && event.ordinal === ids.size + 1 && event.ordinal <= limit) ids.add(event.id)
    else if (event.type === 'outcome' && ids.has(event.id) && !finished.has(event.id) && ['response', 'network-error'].includes(event.result)) finished.add(event.id)
    else throw new Error('验收调用账本次序或记录无效，已阻止真实调用。')
  }
  return events
}

/** Explicit user authorization after the independent 40-case gate failed. */
export async function authorizeSourceQuoteExtension(filePath: string): Promise<void> {
  await locked(filePath, async () => {
    const events = await load(filePath)
    if (events?.some((event) => event.type === 'authorization' && event.id === 'user-2026-10-24-sourced-facts-plus100')) return
    if (effectiveLimit(events) !== 316 || events?.filter((event) => event.type === 'reserved').length !== 284) throw new Error('来源校验追加必须基于已核对的284次账本。')
    await appendDurably(filePath, { type: 'authorization', at: Date.now(), id: 'user-2026-10-24-sourced-facts-plus100', usedAtAuthorization: 284, additionalCalls: 100, limit: 416 })
  })
}

function effectiveLimit(events: Event[] | undefined): number {
  return events?.reduce((limit, event) => event.type === 'authorization' ? event.limit : limit, EVALUATION_CALL_LIMIT) ?? EVALUATION_CALL_LIMIT
}

/** The second explicit authorization retains the completed 156-call campaign. */
export async function authorizeFactSupportExtension(filePath: string): Promise<void> {
  await locked(filePath, async () => {
    const events = await load(filePath)
    if (events?.some((event) => event.type === 'authorization' && event.id === 'user-2026-10-24-fact-support-plus160')) return
    if (effectiveLimit(events) !== 156 || events?.filter((event) => event.type === 'reserved').length !== 156) throw new Error('本轮160次追加必须基于已核对的156次账本。')
    await appendDurably(filePath, { type: 'authorization', at: Date.now(), id: 'user-2026-10-24-fact-support-plus160', usedAtAuthorization: 156, additionalCalls: 160, limit: 316 })
  })
}

/** Explicit one-off operator action authorized by the user on 2026-10-24.
 * Never called by startup, retry or normal model transport. Keeps old bytes. */
export async function authorizeOctober24Extension(filePath: string): Promise<void> {
  await locked(filePath, async () => {
    const events = await load(filePath)
    if (events?.some((event) => event.type === 'authorization')) return
    if (events?.filter((event) => event.type === 'reserved').length !== 96) throw new Error('追加授权必须基于已核对的96次调用，不得重新创建账本。')
    await appendDurably(filePath, { type: 'authorization', at: Date.now(), id: 'user-2026-10-24-plus60', usedAtAuthorization: 96, additionalCalls: 60, limit: 156 })
  })
}

async function appendDurably(filePath: string, event: Event): Promise<void> {
  const file = await open(filePath, 'a', 0o600)
  try { await file.writeFile(`${JSON.stringify(event)}\n`, 'utf8'); await file.sync() }
  finally { await file.close() }
}

async function locked<T>(filePath: string, operation: () => Promise<T>): Promise<T> {
  if (!path.isAbsolute(filePath)) throw new Error('验收账本必须使用固定的绝对路径，避免重启或切换测试目录后重置计数。')
  await mkdir(path.dirname(filePath), { recursive: true })
  const lockPath = `${filePath}.lock`
  let lock: Awaited<ReturnType<typeof open>> | undefined
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try { lock = await open(lockPath, 'wx', 0o600); break }
    catch (error) {
      // Windows can report a just-deleted lock as EPERM while another handle is
      // closing. Retry the SAME lock, never bypass it or mint another ledger.
      if (!['EEXIST', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  if (!lock) throw new Error('验收调用账本被占用；若上次异常退出，请先核查进程与账本锁，不能绕过预算。')
  try { return await operation() }
  finally { await lock.close(); await unlink(lockPath) }
}

async function load(filePath: string): Promise<Event[] | undefined> {
  try { return parseLedger(await readFile(filePath, 'utf8')) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
}

export async function evaluationBudgetStatus(filePath: string): Promise<{ used: number; remaining: number }> {
  return locked(filePath, async () => {
    const events = await load(filePath)
    const used = events?.filter((event) => event.type === 'reserved').length ?? 0
    return { used, remaining: effectiveLimit(events) - used }
  })
}

/** Reservation is fsynced BEFORE transmission. Failed requests, retries, and
 * crashes after reservation all consume a slot. No credentials/body/URL stored. */
export async function reserveEvaluationCall(filePath: string, purpose: Reservation['purpose'] = 'unscoped'): Promise<EvaluationReceipt> {
  return locked(filePath, async () => {
    const events = await load(filePath)
    if (!events) await appendDurably(filePath, { type: 'campaign', campaign: EVALUATION_CAMPAIGN, limit: EVALUATION_CALL_LIMIT, createdAt: Date.now() })
    const used = events?.filter((event) => event.type === 'reserved').length ?? 0
    const limit = effectiveLimit(events)
    if (used >= limit) throw new Error(`本轮真实模型调用已达到${limit}次上限，已停止发送；失败和重试均已计入，不会自动追加预算。`)
    const event: Reservation = { type: 'reserved', id: randomUUID(), ordinal: used + 1, at: Date.now(), purpose }
    await appendDurably(filePath, event)
    return { ledgerPath: filePath, id: event.id, ordinal: event.ordinal }
  })
}

export async function finishEvaluationCall(receipt: EvaluationReceipt, status?: number): Promise<void> {
  await locked(receipt.ledgerPath, async () => {
    const events = await load(receipt.ledgerPath)
    if (!events?.some((event) => event.type === 'reserved' && event.id === receipt.id)) throw new Error('验收调用预留记录丢失。')
    if (events.some((event) => event.type === 'outcome' && event.id === receipt.id)) return
    await appendDurably(receipt.ledgerPath, { type: 'outcome', id: receipt.id, at: Date.now(), result: status === undefined ? 'network-error' : 'response', ...(status === undefined ? {} : { httpStatus: status }) })
  })
}

export function evaluationLedgerForRequest(endpoint: string): string | undefined {
  const filePath = process.env.SPARKCUE_EVALUATION_LEDGER
  if (!filePath) return undefined
  const url = new URL(endpoint)
  // Only literal loopback fixture hosts are exempt; private gateways still count.
  if (['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol)) return undefined
  return filePath
}
