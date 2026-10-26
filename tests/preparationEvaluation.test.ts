import { afterEach, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { preparationEvaluationUsage, reservePreparationEvaluationRequest } from '../src/main/services/preparationEvaluation'
let root = ''
afterEach(async () => { delete process.env.SPARKCUE_0519_QA_LEDGER; if (root) await rm(root, { recursive: true, force: true }) })
it('counts concurrent requests durably and blocks model/search limits separately', async () => {
  root = await mkdtemp(path.join(tmpdir(), 'sparkcue-budget-0519-')); const file = path.join(root, 'ledger.jsonl'); process.env.SPARKCUE_0519_QA_LEDGER = file
  await Promise.all(Array.from({ length: 60 }, () => reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')))
  await expect(reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')).rejects.toThrow('60次')
  for (let n = 0; n < 20; n++) await reservePreparationEvaluationRequest('https://api.deepseek.com/v1/tools/search')
  await expect(reservePreparationEvaluationRequest('https://api.deepseek.com/v1/tools/search')).rejects.toThrow('20次')
  expect(await preparationEvaluationUsage(file)).toEqual({ model: 60, search: 20 })
  await reservePreparationEvaluationRequest('http://127.0.0.1/chat/completions')
  expect(await preparationEvaluationUsage(file)).toEqual({ model: 60, search: 20 })
})
