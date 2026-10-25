import { useState, type Dispatch, type SetStateAction } from 'react'

// Renderer-session only. Navigation must not discard an unfinished form.
const drafts = new Map<string, unknown>()
export function useRetainedState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, update] = useState<T>(() => drafts.has(key) ? drafts.get(key) as T : typeof initial === 'function' ? (initial as () => T)() : initial)
  return [value, next => update(previous => {
    const result = typeof next === 'function' ? (next as (value: T) => T)(previous) : next
    drafts.delete(key)
    drafts.set(key, result)
    if (drafts.size > 256) drafts.delete(drafts.keys().next().value!)
    return result
  })]
}
