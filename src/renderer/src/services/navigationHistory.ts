import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { AppDestination, AppNavigationRequest } from './navigation'

export type AppRoute = AppNavigationRequest & { fields: Record<string, string> }
export class NavigationHistory {
  private routes: AppRoute[] = [{ destination: 'live', fields: {} }]
  private index = 0
  private remembered = new Map<AppDestination, AppRoute>()
  private listeners = new Set<() => void>()
  getSnapshot = (): AppRoute => this.routes[this.index]
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  get canBack(): boolean { return this.index > 0 }
  get canForward(): boolean { return this.index < this.routes.length - 1 }
  getRoute(destination: AppDestination): AppRoute { return this.getSnapshot().destination === destination ? this.getSnapshot() : this.remembered.get(destination) ?? { destination, fields: {} } }
  resolve(request: AppNavigationRequest): AppRoute {
    const previous = this.getRoute(request.destination)
    return { ...previous, ...request, fields: { ...previous.fields, ...request.fields } }
  }
  push(request: AppNavigationRequest): void {
    const next = this.resolve(request)
    if (JSON.stringify(next) === JSON.stringify(this.getSnapshot())) return
    this.routes = [...this.routes.slice(0, this.index + 1), next].slice(-100)
    this.index = this.routes.length - 1
    this.emit()
  }
  peek(offset: number): AppRoute | undefined { return this.routes[this.index + offset] }
  move(offset: number): void {
    if (!this.peek(offset)) return
    this.index += offset
    this.emit()
  }
  private emit(): void { this.remembered.set(this.getSnapshot().destination, this.getSnapshot()); this.listeners.forEach(listener => listener()) }
}
export const navigationHistory = new NavigationHistory()
export function useNavigationRoute(): AppRoute { return useSyncExternalStore(navigationHistory.subscribe, navigationHistory.getSnapshot) }

/** Retained pages keep drafts, but their portals must not cover another root. */
export function useDismissOnRouteLeave(destination: AppDestination, onLeave: () => void): void {
  const route = useNavigationRoute()
  const close = useRef(onLeave)
  close.current = onLeave
  useEffect(() => { if (route.destination !== destination) close.current() }, [route.destination, destination])
}

/** Only explicit navigation enters history. Drafts and business updates stay outside it. */
export function useNavigationField<T extends string>(destination: AppDestination, field: string, initial: T): [T, (value: T) => void] {
  useNavigationRoute()
  const route = navigationHistory.getRoute(destination)
  const value = (field === 'section' ? route.section : field === 'sessionId' ? route.sessionId : route.fields[field]) as T | undefined
  return [value ?? initial, next => { if (next !== (value ?? initial)) window.dispatchEvent(new CustomEvent<AppNavigationRequest>('sparkcue-navigate', { detail: field === 'section' || field === 'sessionId' ? { destination, [field]: next } : { destination, fields: { [field]: next } } })) }]
}
