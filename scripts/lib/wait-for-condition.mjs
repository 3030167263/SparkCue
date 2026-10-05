// Await the check itself before testing truthiness. A pending Promise is not
// proof that the UI operation or its persistence has completed.
export async function waitForCondition(check, { timeoutMs = 20_000, intervalMs = 100, message = 'Condition did not complete' } = {}) {
  if (typeof check !== 'function' || !Number.isFinite(timeoutMs) || timeoutMs <= 0
    || !Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('Invalid wait condition or time budget')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    // A stalled IPC/read must not bypass the overall wait budget either.
    // Race observes late failures; it does not mutate or cancel product state.
    let timer
    let result
    try {
      result = await Promise.race([
        Promise.resolve().then(check),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), Math.max(1, deadline - Date.now())) })
      ])
    } finally {
      clearTimeout(timer)
    }
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, Math.max(0, deadline - Date.now()))))
  }
  throw new Error(message)
}
