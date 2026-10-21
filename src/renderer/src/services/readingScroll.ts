import { readingStep, type ReadingAnchor } from '../../../shared/reading'

export function captureReadingAnchor(feed: HTMLElement, paragraph: HTMLElement | null, follow: boolean): ReadingAnchor {
  const offset = feed.scrollTop, node = paragraph?.firstChild
  if (!node || node.nodeType !== Node.TEXT_NODE || !node.textContent?.length) return { offset, character: 0, inset: 0, follow }
  const top = feed.getBoundingClientRect().top, range = document.createRange()
  let low = 0, high = node.textContent.length - 1
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    range.setStart(node, middle); range.setEnd(node, middle + 1)
    if (range.getBoundingClientRect().top < top) low = middle + 1
    else high = middle
  }
  range.setStart(node, low); range.setEnd(node, low + 1)
  return { offset, character: low, inset: range.getBoundingClientRect().top - top, follow }
}
export function restoreReadingAnchor(feed: HTMLElement, paragraph: HTMLElement | null, anchor: ReadingAnchor): void {
  const node = paragraph?.firstChild
  if (!node || node.nodeType !== Node.TEXT_NODE || !node.textContent?.length) { feed.scrollTop = anchor.offset; return }
  const range = document.createRange(), character = Math.min(anchor.character, node.textContent.length - 1)
  range.setStart(node, character); range.setEnd(node, character + 1)
  feed.scrollTop += range.getBoundingClientRect().top - feed.getBoundingClientRect().top - anchor.inset
}
export function animateReading(feed: HTMLElement, direction: 'next' | 'previous' | 'latest', distance: number, duration: number, done: () => void): () => void {
  const start = feed.scrollTop, max = Math.max(0, feed.scrollHeight - feed.clientHeight)
  const paragraph = feed.querySelector('p'), lineHeight = paragraph ? parseFloat(getComputedStyle(paragraph).lineHeight) || 28 : 28
  const step = readingStep(feed.clientHeight, lineHeight, distance)
  const target = direction === 'latest' ? max : Math.max(0, Math.min(max, start + (direction === 'next' ? step : -step)))
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(target - start) < 1) { feed.scrollTop = target; done(); return () => {} }
  let frame = 0, stopped = false
  const began = performance.now()
  const tick = (now: number): void => {
    if (stopped) return
    const progress = Math.min(1, (now - began) / duration)
    const destination = direction === 'latest' ? Math.max(0, feed.scrollHeight - feed.clientHeight) : target
    feed.scrollTop = start + (destination - start) * (1 - (1 - progress) ** 3)
    if (progress < 1) frame = requestAnimationFrame(tick)
    else done()
  }
  frame = requestAnimationFrame(tick)
  return () => { stopped = true; cancelAnimationFrame(frame) }
}
