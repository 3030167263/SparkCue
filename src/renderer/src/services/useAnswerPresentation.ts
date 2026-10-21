import { useLayoutEffect, useRef } from 'react'

/** A conservative presentation observation after a committed frame. Does not
 * claim OS compositor latency or record hidden/offscreen placeholders as text. */
export function useAnswerPresentation(requestId: string | undefined, text: string) {
  const node = useRef<HTMLDivElement & HTMLParagraphElement>(null)
  const reported = useRef(new Set<string>())
  const hasBody = /[\p{L}\p{N}]/u.test(text)
  useLayoutEffect(() => {
    if (!requestId || !hasBody || reported.current.has(requestId)) return
    let frame = 0, stopped = false
    const check = (): void => {
      const element = node.current
      if (stopped || reported.current.has(requestId) || !element || document.visibilityState !== 'visible') return
      const style = getComputedStyle(element)
      if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0' || !element.getClientRects().length) return
      const firstText = element.firstChild
      if (!firstText || firstText.nodeType !== Node.TEXT_NODE || !firstText.textContent) return
      const firstCharacter = firstText.textContent.search(/[\p{L}\p{N}]/u)
      if (firstCharacter < 0) return
      const range = document.createRange()
      range.setStart(firstText, firstCharacter); range.setEnd(firstText, firstCharacter + 1)
      const rect = range.getBoundingClientRect()
      if (!rect.width || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) return
      let parent = element.parentElement
      while (parent) {
        const bounds = parent.getBoundingClientRect(), css = getComputedStyle(parent)
        if (css.visibility === 'hidden' || css.opacity === '0') return
        if (css.overflowY !== 'visible' && (rect.bottom <= bounds.top || rect.top >= bounds.bottom)) return
        parent = parent.parentElement
      }
      reported.current.add(requestId)
      if (reported.current.size > 500) reported.current.delete(reported.current.values().next().value!)
      void window.interviewApi.llm.presented(requestId, Date.now()).catch(() => { reported.current.delete(requestId) })
    }
    const schedule = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(check) })
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    document.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    return () => {
      stopped = true; cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', schedule)
      document.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
    }
  }, [requestId, hasBody])
  return node
}
