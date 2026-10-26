import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDefaultState } from '../src/shared/defaults'
const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('../src/main/services/storage', () => ({ loadState: vi.fn(), getSecret: vi.fn() }))
import { loadState, getSecret } from '../src/main/services/storage'
import { aiFetch, clearAiTasks, listAiTasks, onAiTaskUpdated, runAiOperation } from '../src/main/services/aiTasks'
import { evaluationBudgetStatus, reserveEvaluationCall } from '../src/main/services/evaluationBudget'

describe('truthful AI task receipts', () => {
  beforeEach(async () => {
    runtime.root = await mkdtemp(path.join(tmpdir(), 'sparkcue-ai-tasks-'))
    vi.mocked(loadState).mockResolvedValue(createDefaultState())
    vi.mocked(getSecret).mockResolvedValue('fixture-private-key')
  })
  afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(runtime.root, { recursive: true, force: true }) })
  it('persists preparation failure guidance without sending another request', async () => {
    const failure = { code: 'invalid-source', action: '查看原文', issue: { field: '第1条事实引用', reason: 'quote-mismatch', explanation: '引用不匹配' } }
    const transport = vi.fn<typeof fetch>(); vi.stubGlobal('fetch', transport)
    await runAiOperation('preparation', async () => ({ requestId: 'failure-guide', phase: 'failed', message: '引用不匹配', failure }), 'failure-guide')
    const rows = JSON.parse(await readFile(path.join(runtime.root, 'ai-tasks.json'), 'utf8'))
    expect(rows[0].result).toMatchObject({ requestId: 'failure-guide', phase: 'failed', failure })
    expect(transport).not.toHaveBeenCalled()
  })
  it('guards even unscoped requests, counts network failure, and never sends call 101', async () => {
    const ledger = path.join(runtime.root, 'budget.jsonl')
    vi.stubEnv('SPARKCUE_EVALUATION_LEDGER', ledger)
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
      expect((await evaluationBudgetStatus(ledger)).used).toBeGreaterThan(0)
      throw new Error('network failed')
    })
    vi.stubGlobal('fetch', transport)
    await expect(aiFetch('https://example.com', { body: '{}' })).rejects.toThrow('network failed')
    expect(await evaluationBudgetStatus(ledger)).toEqual({ used: 1, remaining: 99 })
    for (let i = 1; i < 100; i += 1) await reserveEvaluationCall(ledger)
    await expect(aiFetch('https://example.com', { body: '{}' })).rejects.toThrow('100次上限')
    expect(transport).toHaveBeenCalledTimes(1)
    expect(await evaluationBudgetStatus(ledger)).toEqual({ used: 100, remaining: 0 })
  })
  it('does not count previews, local work or cache as a cloud call', async () => {
    const transport = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', transport)
    await runAiOperation('questions', async () => ({ fromCache: true }), 'task-cache')
    const task = (await listAiTasks()).find((item) => item.id === 'task-cache')!
    expect(task.cacheHit).toBe(true); expect(task.actualCalls).toBe(0)
    expect(task.sentAt).toBeUndefined(); expect(transport).not.toHaveBeenCalled()
  })
  it('records actual transport and response separately; invalid output fails after HTTP success', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 })))
    await expect(runAiOperation('job-analysis', async () => {
      await aiFetch('https://example.com/v1/chat/completions?api_key=fixture-private-key', { method: 'POST', headers: { Authorization: 'Bearer fixture-private-key' }, body: JSON.stringify({ model: 'chosen-model', messages: [{ role: 'user', content: 'keep fixture-private-key secret' }], password: 'never-persist' }) })
      throw new Error('核验失败 fixture-private-key')
    }, 'task-invalid')).rejects.toThrow('核验失败')
    const task = (await listAiTasks()).find((item) => item.id === 'task-invalid')!
    expect(task.phase).toBe('failed'); expect(task.actualCalls).toBe(1); expect(task.requests[0].status).toBe(200)
    expect(task.respondedAt).toBeGreaterThanOrEqual(task.sentAt!)
    expect(task.model).toBe('chosen-model')
    const saved = await readFile(path.join(runtime.root, 'ai-tasks.json'), 'utf8')
    expect(saved).not.toContain('fixture-private-key'); expect(saved).not.toContain('never-persist')
    expect(saved).not.toContain('Authorization')
  })
  it('does not mix parallel operations or let late events replace a newer task', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async () => new Response('{}')))
    const updates: string[] = []
    const remove = onAiTaskUpdated((task) => updates.push(task.id))
    await Promise.all(['older', 'newer'].map((id) => runAiOperation('questions', async () => {
      await aiFetch('https://example.com/chat/completions', { body: JSON.stringify({ model: id }) })
      return { done: true }
    }, `parallel-${id}`)))
    remove()
    const records = await listAiTasks()
    for (const id of ['older', 'newer']) {
      const task = records.find((item) => item.id === `parallel-${id}`)!
      expect(task.model).toBe(id); expect(task.requests).toHaveLength(1); expect(task.phase).toBe('complete')
      expect(updates).toContain(task.id)
    }
  })
  it('keeps cancellation distinct from success and preserves a durable receipt', async () => {
    await runAiOperation('preparation', async () => ({ phase: 'cancelled' }), 'cancel-task')
    const task = (await listAiTasks()).find((item) => item.id === 'cancel-task')!
    expect(task.phase).toBe('cancelled'); expect(task.finishedAt).toBeDefined()
    expect(await readFile(path.join(runtime.root, 'ai-tasks.json'), 'utf8')).toContain('cancel-task')
  })
  it('does not let a closed view or rejected AI candidates report business success', async () => {
    const remove = onAiTaskUpdated(() => { throw new Error('view closed') })
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('{}')))
    await runAiOperation('job-analysis', async () => { await aiFetch('https://example.com', {}); return { usedModel: false } }, 'rejected-candidates')
    remove()
    expect((await listAiTasks()).find((row) => row.id === 'rejected-candidates')?.phase).toBe('failed')
  })
  it('retires late task writes after explicit deletion', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const job = runAiOperation('questions', async () => { await held; return {} }, 'deleted-late')
    await vi.waitFor(async () => expect((await listAiTasks()).some((row) => row.id === 'deleted-late')).toBe(true))
    await clearAiTasks(); release(); await job
    expect(await listAiTasks()).toEqual([])
    expect(JSON.parse(await readFile(path.join(runtime.root, 'ai-tasks.json'), 'utf8'))).toEqual([])
  })
})
