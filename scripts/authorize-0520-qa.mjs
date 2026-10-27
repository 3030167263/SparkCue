// Run only after the user's explicit +35 and +5 authorization. Never resets evidence.
import { open, readFile, unlink } from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
assert.ok(process.argv.includes('--user-approved-35-plus-5'), 'Explicit authorization flag is required')
const file = path.resolve(import.meta.dirname, '../work/0.5.20/real/calls.jsonl')
const lock = await open(`${file}.lock`, 'wx')
try {
  const before = await readFile(file, 'utf8'), rows = before.trimEnd().split('\n').map((row) => JSON.parse(row))
  assert.equal(rows.filter((row) => row.type === 'request').length, 40)
  assert.equal(rows.filter((row) => row.type === 'authorization').length, 0, 'Authorization already recorded; do not append twice')
  const handle = await open(file, 'a')
  try {
    for (const additionalModelCalls of [35, 5]) await handle.writeFile(JSON.stringify({ type: 'authorization', id: randomUUID(), at: Date.now(), additionalModelCalls, note: `User explicitly approved ${additionalModelCalls} additional model requests; no new searches.` }) + '\n')
    await handle.sync()
  } finally { await handle.close() }
  assert.ok((await readFile(file, 'utf8')).startsWith(before))
  console.log(JSON.stringify({ priorRequests: 40, maximumRequests: 80, searchLimit: 0, preservedEvidenceSha256: createHash('sha256').update(before).digest('hex') }))
} finally { await lock.close(); await unlink(`${file}.lock`) }
