export interface LocalAsrConnectionEvent {
  state: 'connected' | 'reconnecting' | 'failed'
  attempt: number
  maxAttempts: number
  message: string
}

export interface LocalAsrSocket {
  isOpen(): boolean
  send(data: string | ArrayBuffer): boolean
  close(): void
}

const MAX_ATTEMPTS = 8
const CONNECT_TIMEOUT_MS = 5_000

/** Keep one capture stream alive while the local service restarts. PCM is
 * discarded during an outage, never buffered and replayed as new speech. */
export async function openRecoveringLocalAsrSocket(
  endpoint: string,
  configure: (socket: WebSocket) => void,
  onMessage: (event: MessageEvent) => void,
  onError?: (error: Error) => void,
  onConnection?: (event: LocalAsrConnectionEvent) => void
): Promise<LocalAsrSocket> {
  let current: WebSocket | undefined
  let stopped = false
  let attempts = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let connectTimer: ReturnType<typeof setTimeout> | undefined
  let initialSettled = false
  let initialResolve: () => void
  let initialReject: (error: Error) => void
  const initial = new Promise<void>((resolve, reject) => {
    initialResolve = resolve
    initialReject = reject
  })

  function clearTimers(): void {
    if (retryTimer !== undefined) clearTimeout(retryTimer)
    if (connectTimer !== undefined) clearTimeout(connectTimer)
    retryTimer = undefined
    connectTimer = undefined
  }

  function failed(message: string): void {
    stopped = true
    clearTimers()
    onConnection?.({ state: 'failed', attempt: attempts, maxAttempts: MAX_ATTEMPTS, message })
    onError?.(new Error(message))
  }

  function connect(): void {
    if (stopped) return
    const socket = new WebSocket(endpoint, 'binary')
    current = socket
    socket.binaryType = 'arraybuffer'
    let handledDisconnect = false
    let opened = false
    const disconnect = (): void => {
      if (handledDisconnect || stopped || current !== socket) return
      handledDisconnect = true
      if (connectTimer !== undefined) clearTimeout(connectTimer)
      connectTimer = undefined
      current = undefined
      if (socket.readyState !== WebSocket.CLOSED) socket.close()
      if (!initialSettled) {
        initialSettled = true
        stopped = true
        initialReject(new Error(`无法连接本地 FunASR：${endpoint}。请在设置中检查服务后重试。`))
        return
      }
      if (attempts >= MAX_ATTEMPTS) {
        failed('本地 FunASR 自动重连未成功。已保存的转写仍在；断线期间的声音未被转写。请检查本地服务后重新开始录音或面试。')
        return
      }
      attempts += 1
      const delay = Math.min(500 * 2 ** (attempts - 1), 4_000)
      onConnection?.({
        state: 'reconnecting', attempt: attempts, maxAttempts: MAX_ATTEMPTS,
        message: `本地 FunASR 连接中断，正在重连（${attempts}/${MAX_ATTEMPTS}）。已有转写已保留；断线期间的声音不会补录。`
      })
      retryTimer = setTimeout(() => { retryTimer = undefined; connect() }, delay)
    }
    connectTimer = setTimeout(disconnect, CONNECT_TIMEOUT_MS)
    socket.addEventListener('open', () => {
      if (stopped || current !== socket || handledDisconnect) { socket.close(); return }
      opened = true
      if (connectTimer !== undefined) clearTimeout(connectTimer)
      connectTimer = undefined
      try { configure(socket) } catch { disconnect(); return }
      const recovered = initialSettled
      onConnection?.({
        state: 'connected', attempt: 0, maxAttempts: MAX_ATTEMPTS,
        message: recovered
          ? '本地 FunASR 已重新连接，继续识别新的声音。已有转写已保留；断线期间的声音未被转写。'
          : '本地 FunASR 已连接。'
      })
      if (!initialSettled) { initialSettled = true; initialResolve() }
    })
    socket.addEventListener('message', (event) => {
      if (!stopped && opened && current === socket && !handledDisconnect) {
        // Opening a transport is not enough: a service can immediately drop
        // it while restarting. Reset the outage budget only after a reply.
        attempts = 0
        onMessage(event)
      }
    })
    // Chromium emits error followed by close; both must schedule one retry.
    socket.addEventListener('error', disconnect)
    socket.addEventListener('close', disconnect)
  }

  connect()
  await initial
  return {
    isOpen: () => !stopped && current?.readyState === WebSocket.OPEN,
    send(data) {
      if (!stopped && current?.readyState === WebSocket.OPEN) { current.send(data); return true }
      return false
    },
    close() {
      stopped = true
      clearTimers()
      const socket = current
      current = undefined
      if (socket && socket.readyState !== WebSocket.CLOSED) socket.close()
    }
  }
}
