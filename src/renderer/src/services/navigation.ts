export type AppDestination = 'live' | 'projects' | 'documents' | 'history' | 'personal' | 'settings'
export interface AppNavigationRequest {
  destination: AppDestination
  section?: string
  sessionId?: string
  fields?: Record<string, string>
}
export function navigateSparkCue(destination: AppDestination, section?: string, sessionId?: string): void {
  window.dispatchEvent(new CustomEvent<AppNavigationRequest>('sparkcue-navigate', { detail: { destination, ...(section === undefined ? {} : { section }), ...(sessionId === undefined ? {} : { sessionId }), ...(destination === 'personal' && sessionId ? { fields: { speechTab: 'history' } } : {}) } }))
}
export function navigateRoute(request: AppNavigationRequest): void { window.dispatchEvent(new CustomEvent<AppNavigationRequest>('sparkcue-navigate', { detail: request })) }
