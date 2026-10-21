import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { isIP } from 'node:net'
import { randomUUID } from 'node:crypto'
import type { KnowledgeDocument } from '../../shared/types'

const MAX_BYTES = 2_000_000
export function companySourceUrl(input: string): URL {
  if (typeof input !== 'string' || input.length > 2000) throw new Error('请输入公开公司页面的 HTTPS 链接。')
  let url: URL
  try { url = new URL(input.trim()) } catch { throw new Error('网址格式无效，请输入完整 HTTPS 链接。') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || (url.port && url.port !== '443')) throw new Error('只读取公开 HTTPS 页面；不接受账号、认证参数、查询参数或非标准端口。可改用无参数公司介绍链接，或导入网页文字。')
  url.hash = ''
  if (url.hostname === 'localhost' || !url.hostname.includes('.') || isIP(url.hostname.replace(/^\[|\]$/gu, ''))) throw new Error('只允许公开网站域名，不访问本机、IP 地址或内网。')
  return url
}

export function isPublicSourceAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split('.').map(Number)
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113))
  }
  // Global unicast only. Reject mapped IPv4, loopback, link-local, ULA and
  // transitional/documentation prefixes rather than attempting to route them.
  if (isIP(address) !== 6) return false
  return /^[23][0-9a-f]{3}:/iu.test(address) && !/^200[12]:/iu.test(address)
}

function entities(text: string): string {
  return text.replace(/&#(x[0-9a-f]+|[0-9]+);/giu, (_match, digits: string) => {
    const code = digits[0].toLowerCase() === 'x' ? Number.parseInt(digits.slice(1), 16) : Number.parseInt(digits, 10)
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' '
  }).replace(/&(amp|lt|gt|quot|apos|nbsp);/gu, (_match, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[name]!))
}

export function extractCompanySource(body: string, url: URL, now = Date.now(), plain = false): KnowledgeDocument {
  const title = plain ? url.hostname : entities(body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu)?.[1]?.replace(/<[^>]*>/gu, ' ') ?? url.hostname).trim().slice(0, 160)
  const text = (plain ? body : entities(body
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<(script|style|noscript|svg|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, ' ')
    .replace(/<\/(?:p|div|section|article|li|h[1-6])\s*>|<br\s*\/?\s*>/giu, '\n')
    .replace(/<[^>]*>/gu, ' ')))
    .replace(/[\t \u00a0]+/gu, ' ').replace(/ *\n */gu, '\n').replace(/\n{3,}/gu, '\n\n').trim()
  if (text.length < 80) throw new Error('页面可读文字不足，可能需要登录或浏览器加载；未绕过限制。请将有权使用的网页文字作为补充材料导入。')
  const content = text.slice(0, 30000)
  return { id: randomUUID(), name: `公司公开资料 · ${title}`, type: 'other', createdAt: now, content,
    metadata: { publicSource: { url: url.href, title, retrievedAt: now, originalCharacters: text.length, importedCharacters: content.length } } }
}

export interface PublicSourceTransport {
  resolve(hostname: string): Promise<Array<{ address: string; family: number }>>
  read(url: URL, address: { address: string; family: number }, signal: AbortSignal): Promise<{ status: number; location?: string; type: string; body: string }>
}
const transport: PublicSourceTransport = {
  resolve: (hostname) => lookup(hostname, { all: true, verbatim: true }),
  read: (url, address, signal) => new Promise((resolve, reject) => {
    // Pin the public address validated below; TLS still validates the hostname.
    // No cookies, authentication, model key or proxy credentials are forwarded.
    const req = request(url, { method: 'GET', signal, headers: { Accept: 'text/html,text/plain', 'Accept-Encoding': 'identity', 'User-Agent': 'SparkCue/0.5.15 PublicSourceReader' },
      lookup: (_hostname, options, callback) => {
        if (typeof options === 'object' && options.all) callback(null, [address])
        else callback(null, address.address, address.family)
      }
    }, (res) => {
      const chunks: Buffer[] = []; let bytes = 0
      const status = res.statusCode ?? 0, type = String(res.headers['content-type'] ?? '')
      if (status >= 300 && status < 400) { res.resume(); resolve({ status, location: res.headers.location, type, body: '' }); return }
      if (status !== 200 || !/^text\/(html|plain)(?:;|$)/iu.test(type) || (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) { res.destroy(); reject(new Error('仅支持可直接访问的公开文字网页；不读取登录页、PDF 或压缩下载。')); return }
      res.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > MAX_BYTES) res.destroy(new Error('网页超过2MB，已停止读取；请导入较短的公司介绍。')); else chunks.push(chunk) })
      res.on('error', reject)
      res.on('end', () => resolve({ status, type, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject); req.end()
  })
}

export async function fetchPublicCompanySource(input: string, network: PublicSourceTransport = transport): Promise<KnowledgeDocument> {
  let url = companySourceUrl(input)
  const controller = new AbortController()
  const deadline = setTimeout(() => controller.abort(), 12000)
  const abort = new Promise<never>((_resolve, reject) => controller.signal.addEventListener('abort', () => reject(new Error('公开页面读取超过12秒，已停止；可重试或导入网页文字。')), { once: true }))
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      const addresses = await Promise.race([network.resolve(url.hostname), abort])
      if (!addresses.length || addresses.some((item) => !isPublicSourceAddress(item.address))) throw new Error('网页地址指向本机、内网或保留地址，已拒绝访问。')
      const result = await Promise.race([network.read(url, addresses[0], controller.signal), abort])
      if (result.status >= 300 && result.status < 400 && result.location) { url = companySourceUrl(new URL(result.location, url).href); continue }
      if (result.status !== 200) throw new Error(`公开页面读取失败（${result.status}），未导入内容。`)
      return extractCompanySource(result.body, url, Date.now(), /^text\/plain/iu.test(result.type))
    }
    throw new Error('网页跳转过多；请使用最终公司介绍页链接。')
  } finally { clearTimeout(deadline) }
}
