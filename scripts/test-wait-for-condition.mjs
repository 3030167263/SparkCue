import assert from 'node:assert/strict'
import { waitForCondition } from './lib/wait-for-condition.mjs'

let attempts = 0
const completed = await waitForCondition(async () => ++attempts === 3 ? { completed: true } : false, { timeoutMs: 1000, intervalMs: 1 })
assert.deepEqual(completed, { completed: true })
assert.equal(attempts, 3)
await assert.rejects(waitForCondition(async () => false, { timeoutMs: 10, intervalMs: 1, message: 'Expected timeout' }), /Expected timeout/)
await assert.rejects(waitForCondition(async () => { throw new Error('Read failed') }), /Read failed/)
for (const options of [{ timeoutMs: 0 }, { timeoutMs: Infinity }, { intervalMs: -1 }, { intervalMs: NaN }]) {
  await assert.rejects(waitForCondition(async () => true, options), /Invalid wait/)
}
await assert.rejects(waitForCondition(null), /Invalid wait/)
await assert.rejects(waitForCondition(() => new Promise(() => {}), { timeoutMs: 10, message: 'Stalled read' }), /Stalled read/)
await assert.rejects(waitForCondition(() => new Promise((resolve) => setTimeout(() => resolve(true), 50)), { timeoutMs: 10, message: 'Late completion' }), /Late completion/)
console.log(JSON.stringify({ passed: true, controlledWaitTests: 11, realProductAcceptance: false }))
