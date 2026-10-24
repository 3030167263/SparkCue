import { build } from 'esbuild'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

// One explicit operator action; never imported by the application or a test runner.
if (!process.argv.includes('--user-approved-2026-10-24')) throw new Error('需明确指定用户2026-10-24已批准的追加60次授权。')
const root = path.resolve(import.meta.dirname, '..')
const ledger = path.resolve(root, '../../outputs/0.5.15-意图与回答/evaluation-calls.jsonl')
const compiled = await build({ stdin: { contents: "export {authorizeOctober24Extension,evaluationBudgetStatus} from './src/main/services/evaluationBudget';", resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const before = await readFile(ledger)
await api.authorizeOctober24Extension(ledger)
const after = await readFile(ledger)
assert.ok(after.subarray(0, before.length).equals(before), '原账本字节不得改写')
console.log(JSON.stringify({ ledger, originalBytesPreserved: true, ...await api.evaluationBudgetStatus(ledger) }))
