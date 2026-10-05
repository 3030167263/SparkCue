import assert from 'node:assert/strict'
import { WebSocket, WebSocketServer } from 'ws'
import { startFunAsrForwarder } from './lib/funasr-passthrough.mjs'

// Controlled loopback transport test. This does NOT validate an ASR model.
const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
await new Promise((resolve) => server.once('listening', resolve))
server.on('connection', (socket) => socket.on('message', (data, binary) => socket.send(data, { binary })))
const backend = `ws://127.0.0.1:${server.address().port}`
let bridge
let socket
let tests = 0
try {
  bridge = await startFunAsrForwarder({ backend, port: 0 })
  socket = new WebSocket(bridge.endpoint, 'binary')
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
  const messages = []
  socket.on('message', (data, binary) => messages.push({ data: Buffer.from(data), binary }))
  socket.send('{"text":"transport-only-fixture"}')
  const pcm = Buffer.from([0, 255, 12, 0, 88, 128])
  socket.send(pcm)
  const deadline = Date.now() + 3_000
  while (messages.length < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(messages.length, 2); tests += 1
  assert.equal(messages[0].data.toString(), '{"text":"transport-only-fixture"}')
  assert.equal(messages[0].binary, false); tests += 1
  assert.deepEqual(messages[1].data, pcm)
  assert.equal(messages[1].binary, true); tests += 1
  assert.equal(bridge.forwardedFrames, 2); tests += 1
  await assert.rejects(startFunAsrForwarder({ backend, port: Number(new URL(bridge.endpoint).port) }), { code: 'EADDRINUSE' }); tests += 1
  for (const forbidden of ['ws://example.com:1234', 'wss://127.0.0.1:1234', 'ws://user:pass@127.0.0.1:1234', 'ws://127.0.0.1:1234?key=value']) {
    await assert.rejects(startFunAsrForwarder({ backend: forbidden, port: 0 })); tests += 1
  }
  await assert.rejects(startFunAsrForwarder({ backend, port: Number(new URL(backend).port) })); tests += 1
  await assert.rejects(startFunAsrForwarder({ backend, port: -1 })); tests += 1
  await bridge.close()
  bridge = undefined
  assert.equal(server.address().port, Number(new URL(backend).port)); tests += 1
  socket.terminate()
  bridge = await startFunAsrForwarder({ backend, port: 0, finalDelayMs: 80 })
  socket = new WebSocket(bridge.endpoint, 'binary')
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
  const delayedMessages = []
  socket.on('message', (data, binary) => delayedMessages.push({ data: Buffer.from(data), binary }))
  const finalText = '{"is_final":true,"text":"exact controlled final bytes"}'
  const partialText = '{"is_final":false,"text":"partial bytes"}'
  socket.send(finalText)
  socket.send(partialText)
  socket.send('{"is_final":true,"text":""}')
  const finalDeadline = Date.now() + 3_000
  while (delayedMessages.length < 3 && Date.now() < finalDeadline) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(delayedMessages.length, 3); tests += 1
  assert.equal(delayedMessages[0].data.toString(), partialText); tests += 1
  assert.equal(delayedMessages[1].data.toString(), '{"is_final":true,"text":""}'); tests += 1
  assert.equal(delayedMessages[2].data.toString(), finalText)
  assert.equal(delayedMessages[2].binary, false); tests += 1
  assert.equal(bridge.delayedFinals.length, 1)
  assert.ok(bridge.delayedFinals[0].deliveredAt - bridge.delayedFinals[0].scheduledAt >= 80); tests += 1
  const snapshot = bridge.delayedFinals
  snapshot[0].delayMs = 0
  assert.equal(bridge.delayedFinals[0].delayMs, 80); tests += 1
  const binaryFinal = Buffer.from(finalText)
  socket.send(binaryFinal)
  socket.send('not-json')
  socket.send('{"type":"audio_ack","is_final":true}')
  const immediateDeadline = Date.now() + 3_000
  while (delayedMessages.length < 6 && Date.now() < immediateDeadline) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(delayedMessages.length, 6)
  assert.deepEqual(delayedMessages[3].data, binaryFinal)
  assert.equal(delayedMessages[3].binary, true); tests += 1
  assert.equal(delayedMessages[4].data.toString(), 'not-json'); tests += 1
  assert.equal(delayedMessages[5].data.toString(), '{"type":"audio_ack","is_final":true}')
  assert.equal(bridge.delayedFinals.length, 1); tests += 1
  socket.send(finalText)
  const pendingDeadline = Date.now() + 3_000
  while (bridge.delayedFinals.length < 2 && Date.now() < pendingDeadline) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(bridge.delayedFinals.length, 2)
  await bridge.close()
  assert.equal(bridge.delayedFinals[1].deliveredAt, null); tests += 1
  bridge = undefined
  for (const finalDelayMs of [-1, 1.5, 30_001, Number.NaN]) {
    await assert.rejects(startFunAsrForwarder({ backend, port: 0, finalDelayMs })); tests += 1
  }
  console.log(JSON.stringify({ passed: true, controlledTransportTests: tests, realAsrAcceptance: false }))
} finally {
  socket?.terminate()
  if (bridge) await bridge.close()
  for (const client of server.clients) client.terminate()
  await new Promise((resolve) => server.close(resolve))
}
