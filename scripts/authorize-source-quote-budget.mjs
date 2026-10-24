import { build } from 'esbuild'
import path from 'node:path'
if (!process.argv.includes('--approved-100')) throw new Error('需要已确认的追加100次授权。')
const root = path.resolve(import.meta.dirname, '..')
const ledger = path.resolve(root, '../../outputs/0.5.15-意图与回答/evaluation-calls.jsonl')
const result = await build({ stdin: { contents: "export { authorizeSourceQuoteExtension, evaluationBudgetStatus } from './src/main/services/evaluationBudget'", resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
await api.authorizeSourceQuoteExtension(ledger)
console.log(JSON.stringify(await api.evaluationBudgetStatus(ledger)))
