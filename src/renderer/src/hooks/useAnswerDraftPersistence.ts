import { useEffect, useRef, useState } from 'react'
import { restoreAnswerDraft } from '../../../shared/answerDraft'
import type { AnswerDraft, AnswerDraftContent } from '../../../shared/types'

export function useAnswerDraftPersistence(options: {
  scope?: string
  stored?: AnswerDraft
  value: AnswerDraftContent
  restore(value: AnswerDraftContent, hadDraft: boolean): void
  save(scope: string, value: AnswerDraftContent): Promise<void>
}): { status: string; failed: boolean; flush(value?: AnswerDraftContent): Promise<boolean> } {
  const [status, setStatus] = useState('尚无未提交草稿')
  const [failed, setFailed] = useState(false)
  const callbacks = useRef(options)
  callbacks.current = options
  const drafts = useRef(new Map<string, AnswerDraftContent>())
  const signatures = useRef(new Map<string, string>())
  const restoring = useRef(false)
  const activeScope = useRef(options.scope)
  activeScope.current = options.scope
  const queue = useRef(Promise.resolve(true))
  const mounted = useRef(true)

  const write = (scope: string, value: AnswerDraftContent): Promise<boolean> => {
    const signature = JSON.stringify(value)
    const task = queue.current.then(async () => {
      if (signatures.current.get(scope) === signature) return true
      if (mounted.current && activeScope.current === scope) { setFailed(false); setStatus('正在保存本机草稿…') }
      try {
        await callbacks.current.save(scope, value)
        signatures.current.set(scope, signature)
        if (mounted.current && activeScope.current === scope && JSON.stringify(drafts.current.get(scope)) === signature) {
          setFailed(false); setStatus('草稿已保存到本机 · 尚未提交回答')
        }
        return true
      } catch {
        if (mounted.current && activeScope.current === scope) {
          setFailed(true); setStatus('草稿保存失败，文字仍在当前输入框；请重试，离开前确认保存成功。')
        }
        return false
      }
    })
    queue.current = task
    return task
  }

  useEffect(() => {
    const scope = options.scope
    const restored = restoreAnswerDraft(options.stored)
    restoring.current = true
    callbacks.current.restore(restored, Boolean(options.stored))
    setFailed(false)
    setStatus(options.stored ? '草稿已恢复 · 尚未提交回答' : '尚无未提交草稿')
    if (scope) {
      drafts.current.set(scope, restored)
      signatures.current.set(scope, JSON.stringify(options.stored ? {
        text: options.stored.text, partialText: options.stored.partialText, inputMode: options.stored.inputMode,
        voiceRecorded: options.stored.voiceRecorded, requiresReview: options.stored.requiresReview
      } : restored))
    }
    return () => {
      const value = scope && drafts.current.get(scope)
      if (scope && value) void write(scope, value)
    }
  }, [options.scope])

  const signature = JSON.stringify(options.value)
  useEffect(() => {
    if (restoring.current) { restoring.current = false; return }
    const scope = options.scope
    if (!scope) return
    const value = { ...options.value }
    drafts.current.set(scope, value)
    if (signatures.current.get(scope) === signature) return
    setStatus('草稿待保存…'); setFailed(false)
    const timer = setTimeout(() => { void write(scope, value) }, 300)
    return () => clearTimeout(timer)
  }, [options.scope, signature])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  return { status, failed, flush: async (override) => {
    const scope = options.scope
    if (!scope) return true
    const value = override ?? drafts.current.get(scope)
    if (!value) return true
    drafts.current.set(scope, value)
    return write(scope, value)
  } }
}
