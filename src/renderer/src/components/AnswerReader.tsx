import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { READING_ACTIONS, READING_LABELS, readingKey, type ReadingAction, type ReadingAnchor, type ReadingSession, type ReadingSettings } from '../../../shared/reading'
import { animateReading, captureReadingAnchor, restoreReadingAnchor } from '../services/readingScroll'
import { useAnswerPresentation } from '../services/useAnswerPresentation'

export function AnswerReader({ session, settings }: { session: ReadingSession; settings: ReadingSettings }): JSX.Element {
  const version = session.versions.find((item) => item.id === session.selectedId)
  const feed = useRef<HTMLDivElement>(null)
  const paragraph = useAnswerPresentation(version?.id, version?.text ?? '')
  const selected = useRef(''), anchors = useRef<Record<string, ReadingAnchor>>({})
  const cancelAnimation = useRef<(() => void)>(), animating = useRef(false)
  const [following, setFollowing] = useState(false), followRef = useRef(false)
  const [below, setBelow] = useState(false)
  const handler = useRef<(action: ReadingAction) => void>(() => {})
  const turns = [...new Set(session.versions.map((item) => item.turnId))]
  const latest = [...session.versions].reverse().find((item) => item.turnId === turns.at(-1))
  const newQuestion = latest && version && latest.turnId !== version.turnId ? latest : undefined
  const newerVersion = version && [...session.versions].reverse().find((item) => item.turnId === version.turnId && item.id !== version.id && session.versions.indexOf(item) > session.versions.indexOf(version))
  const remember = (): void => {
    if (!feed.current || !selected.current) return
    const anchor = captureReadingAnchor(feed.current, paragraph.current, followRef.current)
    anchors.current[selected.current] = anchor
    void window.interviewApi.reading.anchor(selected.current, anchor).catch(() => {})
    setBelow(feed.current.scrollHeight - feed.current.clientHeight - feed.current.scrollTop > 5)
  }
  const stop = (): void => { cancelAnimation.current?.(); cancelAnimation.current = undefined; animating.current = false }
  const manual = (): void => { stop(); followRef.current = false; setFollowing(false); remember() }
  const select = (id: string): void => { remember(); stop(); void window.interviewApi.reading.select(id) }
  const move = (action: 'next' | 'previous' | 'latest'): void => {
    if (!feed.current || animating.current) return
    if (action !== 'latest') { followRef.current = false; setFollowing(false) }
    animating.current = true
    cancelAnimation.current = animateReading(feed.current, action, settings.distance, settings.duration, () => { animating.current = false; remember() })
  }
  handler.current = (action) => {
    if (action === 'question') { if (newQuestion) select(newQuestion.id); return }
    if (action === 'follow') { const enabled = !followRef.current; followRef.current = enabled; setFollowing(enabled); if (enabled) move('latest'); else stop(); remember(); return }
    move(action)
  }
  useEffect(() => window.interviewApi.reading.onAction((action) => handler.current(action)), [])
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (settings.scope !== 'panel' || event.repeat || event.isComposing || event.defaultPrevented || (event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return
      const action = READING_ACTIONS.find((item) => settings.shortcuts[item] && settings.shortcuts[item] === readingKey(event))
      if (action) { event.preventDefault(); handler.current(action) }
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [settings])
  useLayoutEffect(() => {
    stop(); selected.current = ''; anchors.current = { ...session.anchors }
  }, [session.sessionId])
  useLayoutEffect(() => {
    const node = feed.current
    if (!node) return
    const id = version?.id ?? ''
    if (selected.current !== id) {
      stop(); selected.current = id
      const anchor = anchors.current[id] ?? session.anchors[id]
      followRef.current = anchor?.follow ?? false; setFollowing(followRef.current)
      if (anchor) restoreReadingAnchor(node, paragraph.current, anchor)
      else node.scrollTop = 0
    } else if (followRef.current && !animating.current) {
      // Follow is explicit. Continuous streaming never restarts an in-flight animation.
      move('latest')
    } else if (!animating.current && anchors.current[id]) restoreReadingAnchor(node, paragraph.current, anchors.current[id])
    if (!animating.current) remember()
  }, [version?.id, version?.text])
  useEffect(() => {
    const node = feed.current
    if (!node) return
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (animating.current) return
        const anchor = anchors.current[selected.current]
        if (anchor) restoreReadingAnchor(node, paragraph.current, anchor)
        remember()
      })
    })
    observer.observe(node)
    if (paragraph.current) observer.observe(paragraph.current)
    return () => { observer.disconnect(); cancelAnimationFrame(frame); stop() }
  }, [version?.id])
  const caption = (action: ReadingAction): JSX.Element => <>{READING_LABELS[action]}{settings.shortcuts[action] && <kbd>{settings.shortcuts[action].replace('Control', 'Ctrl')}</kbd>}</>
  return <section className="transparent-column ai answer-reader" aria-label="AI 连续阅读">
    <h2>AI 回答建议</h2>
    {version && <div className="reader-heading"><label>阅读轮次<select aria-label="阅读轮次" value={version.turnId} onChange={(event) => { const saved = session.selectedVersions[event.target.value]; const next = session.versions.find((item) => item.id === saved) ?? [...session.versions].reverse().find((item) => item.turnId === event.target.value); if (next) select(next.id) }}>{turns.map((turnId, index) => <option key={turnId} value={turnId}>第 {index + 1} 轮 · {session.versions.find((item) => item.turnId === turnId)?.question}</option>)}</select></label><p>{version.question}</p>
      {session.versions.filter((item) => item.turnId === version.turnId).length > 1 && <label>回答版本<select aria-label="阅读回答版本" value={version.id} onChange={(event) => select(event.target.value)}>{session.versions.filter((item) => item.turnId === version.turnId).map((item, index) => <option value={item.id} key={item.id}>{item.kind === 'outline' ? '快速骨架' : '完整回答'} · {index + 1}</option>)}</select></label>}
    </div>}
    <div ref={feed} className="transparent-feed reader-feed" tabIndex={0} aria-label="AI 回答建议独立滚动区" onScroll={remember} onWheel={manual} onPointerDown={manual} onTouchStart={manual}
      onKeyDown={(event) => {
        const bound = settings.scope === 'panel' && Object.values(settings.shortcuts).includes(readingKey(event.nativeEvent))
        if (bound) { if (event.repeat) event.preventDefault(); return }
        if (!event.ctrlKey && !event.altKey && !event.metaKey && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Space'].includes(event.code)) manual()
      }}>
      <p ref={paragraph} data-reading-version={version?.id}>{version?.text || (version?.needsInput?.length ? '' : version ? '正在准备建议…' : '捕获话题后，在这里流式显示建议。')}</p>
      {version?.needsInput?.length ? <section className="speech-needs-input" aria-label="需要补充"><strong>需要补充</strong>{version.needsInput.map((item, index) => <p key={index}>{item}</p>)}</section> : null}
    </div>
    <div className="reader-footer">
      <small role="status">{following ? '跟随生成' : '阅读位置已锁定'}{below ? ' · 下方还有内容' : ''}{version?.phase === 'generating' ? ' · 仍在生成' : version?.phase === 'error' ? ' · 生成失败，已保留内容' : version?.phase === 'cancelled' ? ' · 已停止生成，内容保留' : ''}</small>
      {newQuestion && <div className="reader-notice"><span>后续追问{newQuestion.phase === 'generating' ? '正在准备' : newQuestion.phase === 'error' ? '生成失败' : newQuestion.phase === 'cancelled' ? '已停止生成' : '已有建议'}：{newQuestion.question}</span><button onClick={() => select(newQuestion.id)}>{caption('question')}</button></div>}
      {newerVersion && <div className="reader-notice"><span>本题{newerVersion.kind === 'answer' ? '完整回答' : '新版'}{newerVersion.phase === 'generating' ? '正在生成' : newerVersion.phase === 'error' ? '生成失败' : newerVersion.phase === 'cancelled' ? '已停止生成' : '已就绪'}</span><button onClick={() => select(newerVersion.id)}>查看新版</button></div>}
      <div className="reader-actions"><button disabled={!version} onClick={() => move('previous')}>{caption('previous')}</button><button disabled={!version} onClick={() => move('next')}>{caption('next')}</button><button disabled={!version} onClick={() => move('latest')}>{caption('latest')}</button><button disabled={!version} aria-pressed={following} onClick={() => handler.current('follow')}>{following ? '关闭跟随' : caption('follow')}</button></div>
    </div>
  </section>
}
