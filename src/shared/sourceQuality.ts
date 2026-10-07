/** Conservative, deterministic source hygiene. Original documents are never
 * rewritten. Spans retain original offsets; only derived views/requests change. */
export interface SourceQualityIssue {
  start: number
  end: number
  kind: 'credential' | 'copy-noise'
  reason: string
  preview: string
}

const CREDENTIAL_PATTERNS = [
  /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}\b/gu,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/gu,
  /\bBearer\s+[A-Za-z0-9._~+\/-]{8,}={0,2}/giu,
  /(?:["']?(?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|client[-_ ]?secret|password|passwd|密钥|秘钥|密码)["']?\s*[:：=]\s*["']?)([^\s"'，。,；;<>&]{4,})/giu
]
const COPY_NOISE = /^(?:立即(?:沟通|投递|申请)|马上(?:沟通|投递)|收藏(?:职位)?|分享(?:职位)?|举报(?:职位)?|返回(?:列表|首页)?|点击查看更多|展开全部|收起|登录(?:后查看)?|注册|扫码(?:查看|下载)|下载\s*APP|上一页|下一页|\[第\s*\d+\s*页\]|第\s*\d+\s*页(?:\s*[/／]\s*共?\s*\d+\s*页)?|[-_=•·\s]{3,})[。.!！]?$/iu

function credentialSpans(text: string): Array<{ start: number; end: number }> {
  return CREDENTIAL_PATTERNS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => {
    const value = match[1] ?? match[0]
    const start = (match.index ?? 0) + match[0].lastIndexOf(value)
    return { start, end: start + value.length }
  })).filter((span) => {
    let value = text.slice(span.start, span.end)
    try { value = decodeURIComponent(value) } catch { /* Unencoded source text. */ }
    return !['[REDACTED]', '[凭据已隐藏]'].includes(value)
  }).sort((a, b) => a.start - b.start || b.end - a.end)
    .filter((span, index, spans) => !spans.slice(0, index).some((prior) => prior.start <= span.start && prior.end >= span.end))
}

export function containsCredentialText(text: string): boolean {
  return credentialSpans(text).length > 0
}

/** Also used before diagnostics are truncated and before business exports. */
export function redactCredentialText(text: string): string {
  let result = text
  for (const span of credentialSpans(text).reverse()) result = `${result.slice(0, span.start)}[凭据已隐藏]${result.slice(span.end)}`
  return result
}

export function analyzeSourceQuality(text: string): SourceQualityIssue[] {
  const credentials: SourceQualityIssue[] = credentialSpans(text).map((span) => ({
    ...span, kind: 'credential', reason: '疑似凭据：不参与岗位、经历分析，也不发送给模型。', preview: '[凭据已隐藏]'
  }))
  const noise: SourceQualityIssue[] = [...text.matchAll(/[^\r\n；;]+/gu)].flatMap((match) => {
    const value = match[0].replace(/^\s*(?:[-*•](?=\s)|\d+[.、)])\s*/u, '').trim()
    if (!value || !COPY_NOISE.test(value)) return []
    const start = (match.index ?? 0) + match[0].indexOf(value)
    return [{ start, end: start + value.length, kind: 'copy-noise' as const, reason: '页面按钮、页码或复制残留，不是岗位要求或个人经历。', preview: value }]
  })
  return [...credentials, ...noise].sort((a, b) => a.start - b.start)
}

export function isUsableSourceStatement(text: string): boolean {
  return Boolean(text.trim()) && !containsCredentialText(text) && !COPY_NOISE.test(text.trim())
}

/** Offset-preserving blanking permits exact anchors to resolve to the untouched
 * source. Credential-bearing clauses are withheld entirely from analysis. */
export function sourceAnalysisText(text: string): string {
  const spans = analyzeSourceQuality(text)
  const withheld = [...text.matchAll(/[^，,。；;\r\n]+/gu)].filter((match) => containsCredentialText(match[0]))
    .map((match) => ({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }))
  let result = text
  for (const span of [...spans, ...withheld].sort((a, b) => b.start - a.start)) {
    // Preserve UTF-16 offsets even when an excluded clause contains emoji.
    result = `${result.slice(0, span.start)}${result.slice(span.start, span.end).replace(/[^\r\n]/g, ' ')}${result.slice(span.end)}`
  }
  return result
}
