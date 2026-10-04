import { describe, expect, it } from 'vitest'
import { isCredentialField, providerErrorMessage, redactProviderEndpoint } from '../src/shared/providerPrivacy'
import { createDefaultState } from '../src/shared/defaults'
import { sanitizeStateForBackup } from '../src/shared/dataBackup'

describe('provider diagnostic redaction', () => {
  it('redacts known keys in literal, JSON-escaped and URL-encoded forms', () => {
    const key = 'synthetic-only+/"test'
    const forms = [key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key), encodeURIComponent(key).replace(/%[0-9A-F]{2}/gu, (part) => part.toLowerCase())]
    for (const form of forms) expect(providerErrorMessage(`401 credential ${form}`, { apiKey: key })).toBe('401 credential [REDACTED]')
  })
  it('redacts before shortening an error detail, including keys crossing the boundary', () => {
    const key = 'synthetic-boundary-secret'
    const message = providerErrorMessage('x'.repeat(232) + key, { apiKey: key }, '', 240)
    expect(message).not.toContain('synthet')
    expect(message.length).toBeLessThanOrEqual(241)
  })
  it('redacts endpoint user information and common signed query values while preserving nonsecret parameters', () => {
    const original = 'https://fixture-user:fixture-pass@example.invalid/chat?token=fixture-token&key=fixture-key&model=fixture'
    const redacted = redactProviderEndpoint(original)
    for (const secret of ['fixture-user', 'fixture-pass', 'fixture-token', 'fixture-key']) expect(redacted).not.toContain(secret)
    expect(redacted).toContain('model=fixture')
    expect(original).toContain('fixture-pass')
    expect(providerErrorMessage(`Fetch ${original}: fixture-pass fixture-token`, { endpoint: original })).not.toMatch(/fixture-(?:user|pass|token|key)/u)
  })
  it('handles malformed endpoints and credential-bearing error fields without swallowing useful failures', () => {
    expect(redactProviderEndpoint('https://user:password@/chat?api_key=fixture')).not.toMatch(/user|password@|=fixture/u)
    const message = providerErrorMessage('401 {"authorization":"Bearer unknown-value","password":"escaped\\"value"} network unavailable')
    expect(message).not.toMatch(/unknown-value|escaped/u)
    expect(message).toContain('401')
    expect(message).toContain('network unavailable')
  })
  it('leaves ordinary messages intact and provides a fallback for non-error throws', () => {
    expect(providerErrorMessage(new Error('连接失败：429 请求过多，请稍后重试'))).toBe('连接失败：429 请求过多，请稍后重试')
    expect(providerErrorMessage({ error: 'unknown' }, {}, '无法连接服务')).toBe('无法连接服务')
    expect(isCredentialField('maxOutputTokens')).toBe(false)
  })
  it('excludes URL credentials from backups without mutating the configured provider', () => {
    const state = createDefaultState()
    state.providers[0].endpoint = 'https://fixture-user:fixture-password@example.invalid/chat?key=fixture-key&vendor_secret=fixture-vendor&model=fixture'
    const clean = sanitizeStateForBackup(state)
    expect(clean.providers[0].endpoint).not.toMatch(/fixture-(?:user|password|key|vendor)/u)
    expect(clean.providers[0].endpoint).toContain('model=fixture')
    expect(state.providers[0].endpoint).toContain('fixture-password')
  })
})
