import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'

if (!process.argv.includes('--approved-160')) throw new Error('需要明确的本轮160次授权参数。')
const root = path.resolve(import.meta.dirname, '..')
const ledger = path.resolve(root, '../../outputs/0.5.15-意图与回答/evaluation-calls.jsonl')
const compiled = await build({ stdin: { contents: "export {authorizeFactSupportExtension,evaluationBudgetStatus} from './src/main/services/evaluationBudget';", resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const before = await readFile(ledger)
await api.authorizeFactSupportExtension(ledger)
assert((await readFile(ledger)).subarray(0, before.length).equals(before))
console.log(JSON.stringify({ originalBytesPreserved: true, ...await api.evaluationBudgetStatus(ledger) }))
