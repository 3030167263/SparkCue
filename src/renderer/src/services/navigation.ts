export type AppDestination = 'live' | 'projects' | 'documents' | 'history' | 'personal' | 'settings'
export interface AppNavigationRequest {
  destination: AppDestination
  section?: string
  sessionId?: string
}
export function navigateSparkCue(destination: AppDestination, section?: string, sessionId?: string): void {
  window.dispatchEvent(new CustomEvent<AppNavigationRequest>('sparkcue-navigate', { detail: { destination, section, sessionId } }))
}
