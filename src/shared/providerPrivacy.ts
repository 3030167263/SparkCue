import { redactCredentialText } from './sourceQuality'

const REDACTED = '[REDACTED]'

export function isCredentialField(key: string): boolean {
  return /^(?:authorization|proxy-authorization|api[-_]?key|x-api-key|x-goog-api-key|key|token|password|passwd|secret|client[-_]?secret|access[-_]?token|refresh[-_]?token|credential|cookie|signature)$/iu.test(key.trim())
}

/** Used for saved request snapshots, not for the actual provider request. */
export function redactProviderEndpoint(endpoint: string): string {
  try {
    const url = new URL(endpoint)
    if (url.username) url.username = REDACTED
    if (url.password) url.password = REDACTED
    for (const key of [...url.searchParams.keys()]) {
      if (isCredentialField(key)) url.searchParams.set(key, REDACTED)
    }
    return url.toString()
  } catch {
    return endpoint
      .replace(/(\/\/)[^/@\s]+@/gu, `$1${REDACTED}@`)
      .replace(/([?&](?:api[-_]?key|key|token|secret|client[-_]?secret|password|authorization|access[-_]?token|refresh[-_]?token|signature)=)[^&#\s]*/giu, `$1${REDACTED}`)
  }
}

interface ErrorPrivacyContext { apiKey?: string; endpoint?: string }

function credentialVariants(value: string): string[] {
  const encoded = encodeURIComponent(value)
  const escaped = JSON.stringify(value).slice(1, -1)
  return [value, escaped, escaped.replace(/\//gu, '\\/'), encoded, encoded.replace(/%[0-9A-F]{2}/gu, (part) => part.toLowerCase()), new URLSearchParams({ value }).toString().slice(6)]
}

/** Redact before truncating, so a key straddling the display limit cannot leak a prefix. */
export function providerErrorMessage(error: unknown, context: ErrorPrivacyContext = {}, fallback = '服务请求失败', maxLength = 800): string {
  let message = error instanceof Error ? error.message : typeof error === 'string' ? error : fallback
  const credentials: string[] = context.apiKey ? [context.apiKey] : []
  if (context.endpoint) {
    try {
      const url = new URL(context.endpoint)
      for (const value of [url.username, url.password]) {
        if (value) {
          credentials.push(value)
          try { credentials.push(decodeURIComponent(value)) } catch { /* Keep the encoded value. */ }
        }
      }
      for (const [key, value] of url.searchParams) if (value && isCredentialField(key)) credentials.push(value)
    } catch { /* Malformed URLs are covered by the error-text patterns below. */ }
  }
  const variants = [...new Set(credentials.flatMap(credentialVariants))].filter(Boolean).sort((a, b) => b.length - a.length)
  for (const value of variants) message = message.split(value).join(REDACTED)
  message = message
    .replace(/\bBearer\s+[^\s"',;}]+/giu, `Bearer ${REDACTED}`)
    .replace(/((?:["'])(?:authorization|proxy-authorization|api[-_]?key|x-api-key|x-goog-api-key|password|passwd|secret|client[-_]?secret|access[-_]?token|refresh[-_]?token|credential|cookie)(?:["'])\s*:\s*")(?:\\.|[^"\\])*"/giu, `$1${REDACTED}"`)
    .replace(/([?&](?:api[-_]?key|key|token|secret|client[-_]?secret|password|authorization|access[-_]?token|refresh[-_]?token|signature)=)[^&#\s"']*/giu, `$1${REDACTED}`)
    .replace(/(\/\/)[^/@\s]+@/gu, `$1${REDACTED}@`)
  message = redactCredentialText(message)
  return message.length > maxLength ? `${message.slice(0, maxLength)}…` : message
}
