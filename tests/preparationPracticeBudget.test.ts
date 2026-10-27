import { afterEach, describe, expect, it } from 'vitest'
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { reservePreparationPracticeQaCall } from '../src/main/services/preparationPracticeBudget'

let root = ''
afterEach(async () => { delete process.env.SPARKCUE_0520_QA_LEDGER; if (root) await rm(root, { recursive: true, force: true }) })
describe('0.5.20真实调用预算', () => {
  it('并发请求在发送前记录，40次后停止，搜索不允许', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'sparkcue-0520-budget-'))
    const file = path.join(root, 'calls.jsonl'); process.env.SPARKCUE_0520_QA_LEDGER = file
    await expect(reservePreparationPracticeQaCall('https://api.deepseek.com/v1/tools/search')).rejects.toThrow(/不允许/u)
    await Promise.all(Array.from({ length: 40 }, () => reservePreparationPracticeQaCall('https://api.deepseek.com/chat/completions')))
    await expect(reservePreparationPracticeQaCall('https://api.deepseek.com/chat/completions')).rejects.toThrow(/40次/u)
    await reservePreparationPracticeQaCall('http://127.0.0.1:1234/chat')
    expect((await readFile(file, 'utf8')).trim().split('\n')).toHaveLength(41)
    const old = await readFile(file, 'utf8')
    await appendFile(file, JSON.stringify({ type: 'authorization', id: 'user-approved-addition', additionalModelCalls: 40, note: 'test authorization' }) + '\n')
    await Promise.all(Array.from({ length: 40 }, () => reservePreparationPracticeQaCall('https://api.deepseek.com/chat/completions')))
    await expect(reservePreparationPracticeQaCall('https://api.deepseek.com/chat/completions')).rejects.toThrow(/80次/u)
    expect((await readFile(file, 'utf8')).startsWith(old)).toBe(true)
  })
})
