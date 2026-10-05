import { WebSocket, WebSocketServer } from 'ws'

// Test transport only: forward original real FunASR frames unchanged. Never
// synthesise ASR messages or run/install an engine. Own only the listening port
// and the connections created here; an existing listener is never replaced.
export async function startFunAsrForwarder({ backend, port = 10095, finalDelayMs = 0 }) {
  const target = new URL(backend)
  if (target.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
    || target.username || target.password || target.search) throw new Error('Forwarder requires a credential-free loopback FunASR endpoint')
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid loopback test port')
  if (!Number.isInteger(finalDelayMs) || finalDelayMs < 0 || finalDelayMs > 30_000) throw new Error('Invalid controlled final delivery delay')
  if (port > 0 && Number(target.port || 80) === port) throw new Error('Forwarder must not connect to its own port')
  const server = new WebSocketServer({ host: '127.0.0.1', port })
  await new Promise((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  const pairs = new Set()
  let forwardedFrames = 0
  const delayedFinals = []
  server.on('connection', (client) => {
    const upstream = new WebSocket(target, 'binary', { handshakeTimeout: 8_000 })
    const pair = { client, upstream, timers: new Set() }
    const pending = []
    pairs.add(pair)
    const discardTimers = () => {
      for (const timer of pair.timers) clearTimeout(timer)
      pair.timers.clear()
    }
    const terminatePair = () => {
      discardTimers()
      pairs.delete(pair)
      client.terminate()
      upstream.terminate()
    }
    client.on('message', (data, binary) => {
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(data, { binary })
        forwardedFrames += 1
      } else if (upstream.readyState === WebSocket.CONNECTING) pending.push({ data, binary })
    })
    upstream.on('open', () => {
      for (const item of pending.splice(0)) {
        upstream.send(item.data, { binary: item.binary })
        forwardedFrames += 1
      }
    })
    upstream.on('message', (data, binary) => {
      if (client.readyState !== WebSocket.OPEN) return
      let delay = false
      if (finalDelayMs && !binary) {
        try {
          const message = JSON.parse(data.toString())
          delay = message.is_final === true && typeof message.text === 'string' && Boolean(message.text.trim())
        } catch { /* Unclassified frames always pass unchanged and immediately. */ }
      }
      if (!delay) { client.send(data, { binary }); return }
      // Fault injection only: preserve exact bytes, delay genuine final text.
      // Never count this controlled delivery as normal ASR latency evidence.
      const delivery = { scheduledAt: Date.now(), delayMs: finalDelayMs, deliveredAt: null }
      delayedFinals.push(delivery)
      const timer = setTimeout(() => {
        pair.timers.delete(timer)
        if (client.readyState === WebSocket.OPEN) {
          client.send(data, { binary })
          delivery.deliveredAt = Date.now()
        }
      }, finalDelayMs)
      pair.timers.add(timer)
    })
    upstream.on('error', terminatePair)
    client.on('error', terminatePair)
    upstream.on('close', () => { discardTimers(); pairs.delete(pair); client.close() })
    client.on('close', () => { discardTimers(); pairs.delete(pair); upstream.close() })
  })
  return {
    endpoint: `ws://127.0.0.1:${server.address().port}`,
    get forwardedFrames() { return forwardedFrames },
    get delayedFinals() { return delayedFinals.map((item) => ({ ...item })) },
    async close() {
      for (const pair of pairs) {
        for (const timer of pair.timers) clearTimeout(timer)
        pair.timers.clear()
        pair.client.terminate(); pair.upstream.terminate()
      }
      pairs.clear()
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    }
  }
}
