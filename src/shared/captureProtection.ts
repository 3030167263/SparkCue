export const WDA_NONE = 0x00000000
export const WDA_EXCLUDEFROMCAPTURE = 0x00000011

export interface CaptureWindowStatus {
  handle: string
  windowId?: number
  kind: 'application' | 'native-dialog'
  requestedAffinity: number
  actualAffinity?: number
  state: 'verified' | 'failed' | 'unverified' | 'unsupported'
  setError?: number
  queryError?: number
  message: string
}

export interface CaptureProtectionStatus {
  enabled: boolean
  supported: boolean
  windows: CaptureWindowStatus[]
  verified: boolean
  message: string
}

/** Missing legacy values must enable protection, but an explicit false survives. */
export function normalizeCaptureProtection(value: unknown): boolean {
  return typeof value === 'boolean' ? value : true
}
