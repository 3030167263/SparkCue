// Shared isolated desktop checks. These synthetic audio tracks do not prove ASR quality.
export async function checkPendingVoiceCancellation(page, running, sectionName) {
  const evidence = []
  for (const action of ['keyboard', 'leave-page']) {
    await page.evaluate(() => {
      window.__voiceCancellation = { calls: 0, stopped: 0 }
      navigator.mediaDevices.getUserMedia = async () => {
        window.__voiceCancellation.calls += 1
        return new Promise((resolve) => { window.__voiceCancellation.release = () => {
          const stream = new AudioContext().createMediaStreamDestination().stream
          for (const track of stream.getTracks()) {
            const stop = track.stop.bind(track)
            track.stop = () => { window.__voiceCancellation.stopped += 1; stop() }
          }
          resolve(stream)
        } })
      }
    })
    await running.getByRole('button', { name: '语音', exact: true }).click()
    await running.getByRole('button', { name: '开始录音', exact: true }).click()
    await page.waitForFunction(() => Boolean(window.__voiceCancellation.release))
    await running.getByRole('button', { name: '开始录音', exact: true }).click()
    if (action === 'keyboard') await running.getByRole('button', { name: '键盘', exact: true }).click()
    else await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
    await page.evaluate(() => window.__voiceCancellation.release())
    await page.waitForFunction(() => window.__voiceCancellation.stopped >= 1)
    const result = await page.evaluate(() => ({ calls: window.__voiceCancellation.calls, stopped: window.__voiceCancellation.stopped }))
    if (result.calls !== 1) throw new Error('重复点击启动了多个麦克风权限请求')
    if (action === 'leave-page') await page.locator('.project-section-tabs button').filter({ hasText: sectionName }).click()
    if (await running.getByText('正在录音与识别', { exact: true }).count()) throw new Error('取消启动后仍显示正在录音')
    evidence.push({ action, ...result })
  }
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream })
  return evidence
}

export async function checkLongAnswerScroll(running) {
  return running.locator('textarea').evaluate((textarea) => {
    const original = textarea.value
    const pane = textarea.closest('.answer-card-scroll')
    const originalScroll = textarea.scrollTop, originalPaneScroll = pane.scrollTop
    textarea.value = Array.from({ length: 80 }, (_, i) => `长回答滚动检查 ${i + 1}`).join('\n')
    textarea.scrollTop = textarea.scrollHeight
    const scrolled = textarea.scrollTop > 0 && textarea.scrollHeight > textarea.clientHeight
    textarea.scrollIntoView({ block: 'nearest' })
    const field = textarea.getBoundingClientRect(), viewport = pane.getBoundingClientRect()
    const visibleHeight = Math.max(0, Math.min(field.bottom, viewport.bottom) - Math.max(field.top, viewport.top))
    textarea.value = original
    textarea.scrollTop = originalScroll
    pane.scrollTop = originalPaneScroll
    if (!scrolled || visibleHeight < 50) throw new Error(`长回答无法正常滚动和查看：${JSON.stringify({ scrolled, visibleHeight })}`)
    return { scrolled, visibleHeight }
  })
}
