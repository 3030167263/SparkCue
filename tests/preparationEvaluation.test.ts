import { afterEach, expect, it } from 'vitest'
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises'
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
  const original = await readFile(file, 'utf8')
  await appendFile(file, `${JSON.stringify({ type: 'authorization-extension', campaign: 'sparkcue-0.5.19-followup', additionalModelLimit: 60, additionalSearchLimit: 0, at: Date.now() })}\n`)
  for (let n = 0; n < 60; n++) await reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')
  expect((await readFile(file, 'utf8')).startsWith(original)).toBe(true)
  expect(await preparationEvaluationUsage(file)).toEqual({ model: 120, search: 20 })
  await expect(reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')).rejects.toThrow('120次')
  await expect(reservePreparationEvaluationRequest('https://api.deepseek.com/v1/tools/search')).rejects.toThrow('20次')
  await reservePreparationEvaluationRequest('http://127.0.0.1/chat/completions')
  expect(await preparationEvaluationUsage(file)).toEqual({ model: 120, search: 20 })
  await appendFile(file, `${JSON.stringify({ type: 'authorization-extension', campaign: 'sparkcue-0.5.19-balance-recovery', additionalModelLimit: 30, additionalSearchLimit: 0, at: Date.now() })}\n`)
  for (let n = 0; n < 30; n++) await reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')
  expect(await preparationEvaluationUsage(file)).toEqual({ model: 150, search: 20 })
  await expect(reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')).rejects.toThrow('150次')
  await appendFile(file, `${JSON.stringify({ type: 'authorization-extension', campaign: 'sparkcue-0.5.19-targeted-balance-retry', additionalModelLimit: 6, additionalSearchLimit: 0, at: Date.now() })}\n`)
  for (let n = 0; n < 6; n++) await reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')
  expect(await preparationEvaluationUsage(file)).toEqual({ model: 156, search: 20 })
  await expect(reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')).rejects.toThrow('156次')
  await expect(reservePreparationEvaluationRequest('https://api.deepseek.com/v1/tools/search')).rejects.toThrow('20次')
}, 30000)
