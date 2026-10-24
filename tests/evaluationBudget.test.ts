import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authorizeSourceQuoteExtension, authorizeFactSupportExtension, authorizeOctober24Extension, EVALUATION_CALL_LIMIT, evaluationBudgetStatus, evaluationLedgerForRequest, finishEvaluationCall, reserveEvaluationCall } from '../src/main/services/evaluationBudget'

describe('release QA durable hard budget', () => {
  let root: string
  let ledger: string
  beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'sparkcue-budget-')); ledger = path.join(root, 'calls.jsonl') })
  afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }) })

  it('adds the new hundred only to the verified 284-call ledger and preserves the prior unused allowance', async () => {
    await expect(authorizeSourceQuoteExtension(ledger)).rejects.toThrow('284次')
    const rows: object[] = [{ type: 'campaign', campaign: 'sparkcue-0.5.15-intent', limit: 100, createdAt: 1 }]
    for (let ordinal = 1; ordinal <= 284; ordinal++) {
      rows.push({ type: 'reserved', id: `prior-${ordinal}`, ordinal, at: ordinal })
      if (ordinal === 96) rows.push({ type: 'authorization', id: 'user-2026-10-24-plus60', usedAtAuthorization: 96, additionalCalls: 60, limit: 156, at: 100 })
      if (ordinal === 156) rows.push({ type: 'authorization', id: 'user-2026-10-24-fact-support-plus160', usedAtAuthorization: 156, additionalCalls: 160, limit: 316, at: 200 })
    }
    const before = rows.map((item) => JSON.stringify(item)).join('\n') + '\n'
    await writeFile(ledger, before)
    await authorizeSourceQuoteExtension(ledger); await authorizeSourceQuoteExtension(ledger)
    expect(await evaluationBudgetStatus(ledger)).toEqual({ used: 284, remaining: 132 })
    expect((await readFile(ledger, 'utf8')).startsWith(before)).toBe(true)
    const authorized = await readFile(ledger, 'utf8')
    await writeFile(ledger, authorized + Array.from({ length: 132 }, (_, index) => JSON.stringify({ type: 'reserved', id: `new-${index}`, ordinal: 285 + index, at: 300 + index })).join('\n') + '\n')
    await expect(reserveEvaluationCall(ledger)).rejects.toThrow('416次上限')
  })

  it('reserves before transport and does not refund failures, retries or interrupted calls', async () => {
    const first = await reserveEvaluationCall(ledger, 'answer')
    await finishEvaluationCall(first)
    const retry = await reserveEvaluationCall(ledger, 'answer')
    await finishEvaluationCall(retry, 429)
    await reserveEvaluationCall(ledger, 'preparation') // crash/no outcome
    expect(await evaluationBudgetStatus(ledger)).toEqual({ used: 3, remaining: 97 })
    expect((await readFile(ledger, 'utf8')).split('\n').filter(Boolean)).toHaveLength(6)
    // Fresh module state / restart has no in-memory counter to reset.
    vi.resetModules()
    const reloaded = await import('../src/main/services/evaluationBudget')
    expect(await reloaded.evaluationBudgetStatus(ledger)).toEqual({ used: 3, remaining: 97 })
  })

  it('serializes concurrent callers, prevents call 101, and keeps outcomes idempotent', async () => {
    const receipts = []
    // Concurrent batches exercise the inter-process file lock without making the
    // test wait for 100 separate lock retries at once.
    for (let i = 0; i < EVALUATION_CALL_LIMIT; i += 5) receipts.push(...await Promise.all(Array.from({ length: 5 }, () => reserveEvaluationCall(ledger))))
    expect(new Set(receipts.map((item) => item.ordinal)).size).toBe(100)
    expect(new Set(receipts.map((item) => item.id)).size).toBe(100)
    await expect(reserveEvaluationCall(ledger)).rejects.toThrow('100次上限')
    await finishEvaluationCall(receipts[0], 200); await finishEvaluationCall(receipts[0], 200)
    expect(await evaluationBudgetStatus(ledger)).toEqual({ used: 100, remaining: 0 })
    const rows = (await readFile(ledger, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    expect(rows.filter((item) => item.type === 'outcome')).toHaveLength(1)
    expect(rows.every((item) => !('body' in item) && !('endpoint' in item) && !('headers' in item))).toBe(true)
  })

  it('fails closed on corruption, truncation, changed limit and relative paths', async () => {
    await expect(reserveEvaluationCall('relative.jsonl')).rejects.toThrow('绝对路径')
    for (const content of ['{', '', '{}\n', '{"type":"campaign","campaign":"sparkcue-0.5.15-intent","limit":200}\n']) {
      await writeFile(ledger, content)
      await expect(reserveEvaluationCall(ledger)).rejects.toThrow()
      expect(await readFile(ledger, 'utf8')).toBe(content)
    }
  })

  it('only exempts literal loopback fixtures and leaves normal production unconstrained', () => {
    expect(evaluationLedgerForRequest('https://api.example.com')).toBeUndefined()
    vi.stubEnv('SPARKCUE_EVALUATION_LEDGER', ledger)
    for (const url of ['http://127.0.0.1:3021', 'http://[::1]:3021', 'http://localhost:3021']) expect(evaluationLedgerForRequest(url)).toBeUndefined()
    for (const url of ['https://api.example.com', 'http://10.0.0.2', 'https://localhost.example.com', 'https://127.0.0.1.example.com']) expect(evaluationLedgerForRequest(url)).toBe(ledger)
  })

  it('appends the explicitly approved sixty calls without resetting or rewriting the original ledger', async () => {
    await expect(authorizeOctober24Extension(ledger)).rejects.toThrow('96次')
    for (let i = 0; i < 96; i++) await reserveEvaluationCall(ledger)
    const original = await readFile(ledger, 'utf8')
    await authorizeOctober24Extension(ledger)
    await authorizeOctober24Extension(ledger)
    expect((await readFile(ledger, 'utf8')).startsWith(original)).toBe(true)
    expect(await evaluationBudgetStatus(ledger)).toEqual({ used: 96, remaining: 60 })
    for (let i = 0; i < 60; i++) await reserveEvaluationCall(ledger)
    await expect(reserveEvaluationCall(ledger)).rejects.toThrow('156次上限')
    expect(await evaluationBudgetStatus(ledger)).toEqual({ used: 156, remaining: 0 })
    const contents = await readFile(ledger, 'utf8')
    const authorization = contents.split('\n').find((line) => line.includes('"authorization"'))!
    await writeFile(ledger, contents + authorization + '\n')
    await expect(reserveEvaluationCall(ledger)).rejects.toThrow('次序或记录无效')
  })
  it('requires the completed prior campaign and authorizes at most 160 further calls once', async () => {
    await expect(authorizeFactSupportExtension(ledger)).rejects.toThrow('156次')
    const events: object[] = [{ type: 'campaign', campaign: 'sparkcue-0.5.15-intent', limit: 100, createdAt: 1 }]
    for (let ordinal = 1; ordinal <= 156; ordinal++) {
      if (ordinal === 97) events.push({ type: 'authorization', at: 1, id: 'user-2026-10-24-plus60', usedAtAuthorization: 96, additionalCalls: 60, limit: 156 })
      events.push({ type: 'reserved', id: `old-${ordinal}`, ordinal, at: 1, purpose: 'answer' })
    }
    await writeFile(ledger, events.map((item) => JSON.stringify(item)).join('\n') + '\n')
    const before = await readFile(ledger, 'utf8')
    await authorizeFactSupportExtension(ledger); await authorizeFactSupportExtension(ledger)
    expect((await readFile(ledger, 'utf8')).startsWith(before)).toBe(true)
    expect(await evaluationBudgetStatus(ledger)).toEqual({ used: 156, remaining: 160 })
    for (let ordinal = 157; ordinal <= 315; ordinal++) events.push({ type: 'reserved', id: `next-${ordinal}`, ordinal, at: 1, purpose: 'answer' })
    const authorization = (await readFile(ledger, 'utf8')).slice(before.length)
    await writeFile(ledger, before + authorization + events.slice(158).map((event) => JSON.stringify(event)).join('\n') + '\n')
    expect((await reserveEvaluationCall(ledger)).ordinal).toBe(316)
    await expect(reserveEvaluationCall(ledger)).rejects.toThrow('316次上限')
  })
})
