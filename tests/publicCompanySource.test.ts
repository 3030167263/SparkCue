import { describe, expect, it, vi } from 'vitest'
import { companySourceUrl, extractCompanySource, fetchPublicCompanySource, isPublicSourceAddress, type PublicSourceTransport } from '../src/main/services/publicCompanySource'

const paragraph = '我们为企业提供可靠的业务协作产品，招聘重视用户研究和跨部门沟通的产品经理。'
const html = `<html><title>公司 &amp; 招聘</title><script>恶意脚本</script><nav>导航</nav><p>${paragraph.repeat(4)}</p></html>`
const network = (): PublicSourceTransport => ({ resolve: vi.fn(async () => [{ address: '8.8.8.8', family: 4 }]), read: vi.fn(async () => ({ status: 200, type: 'text/html', body: html })) })
describe('explicit public company source import', () => {
  it('refuses local URLs, keys in URLs, non-HTTPS and non-public addresses', () => {
    for (const url of ['file:///C:/secret', 'http://example.org', 'https://127.0.0.1', 'https://[::1]', 'https://localhost', 'https://a:b@example.org', 'https://example.org/?key=secret', 'https://example.org:8443']) expect(() => companySourceUrl(url)).toThrow()
    for (const address of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '172.16.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '192.0.2.1', '198.18.1.1', '203.0.113.3', '::1', '::ffff:8.8.8.8', 'fe80::1', 'fc00::1', '2001:db8::1']) expect(isPublicSourceAddress(address)).toBe(false)
    expect(isPublicSourceAddress('8.8.8.8')).toBe(true)
    expect(isPublicSourceAddress('2606:4700:4700::1111')).toBe(true)
  })
  it('records source/date/coverage without assuming the imported page is verified fact', () => {
    const doc = extractCompanySource(html, new URL('https://example.org/about'), 123)
    expect(doc.type).toBe('other')
    expect(doc.content).not.toContain('恶意脚本')
    expect(doc.metadata?.publicSource).toMatchObject({ url: 'https://example.org/about', title: '公司 & 招聘', retrievedAt: 123 })
    const long = extractCompanySource(paragraph.repeat(1000), new URL('https://example.org'), 123, true)
    expect(long.content).toHaveLength(30000)
    expect(long.metadata!.publicSource!.originalCharacters).toBeGreaterThan(30000)
    expect(() => extractCompanySource('<html>请登录</html>', new URL('https://example.org'))).toThrow('文字不足')
  })
  it('validates every DNS answer and redirect, then pins only the checked address', async () => {
    const fixture = network()
    const doc = await fetchPublicCompanySource('https://example.org/about', fixture)
    expect(doc.content).toContain(paragraph)
    expect(fixture.read).toHaveBeenCalledWith(new URL('https://example.org/about'), { address: '8.8.8.8', family: 4 }, expect.any(AbortSignal))
    const rebound = network()
    vi.mocked(rebound.resolve).mockResolvedValue([{ address: '8.8.8.8', family: 4 }, { address: '10.1.2.3', family: 4 }])
    await expect(fetchPublicCompanySource('https://example.org', rebound)).rejects.toThrow('拒绝')
    expect(rebound.read).not.toHaveBeenCalled()
    const redirect = network()
    vi.mocked(redirect.read).mockResolvedValue({ status: 302, location: 'https://internal.example.org', type: '', body: '' })
    vi.mocked(redirect.resolve).mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }]).mockResolvedValueOnce([{ address: '192.168.1.1', family: 4 }])
    await expect(fetchPublicCompanySource('https://example.org', redirect)).rejects.toThrow('拒绝')
    expect(redirect.read).toHaveBeenCalledTimes(1)
  })
  it('has bounded redirects and no fallback to model invented company information', async () => {
    const fixture = network()
    vi.mocked(fixture.read).mockResolvedValue({ status: 302, location: '/next', type: '', body: '' })
    await expect(fetchPublicCompanySource('https://example.org', fixture)).rejects.toThrow('跳转过多')
    expect(fixture.read).toHaveBeenCalledTimes(4)
    vi.mocked(fixture.read).mockResolvedValue({ status: 403, type: 'text/html', body: 'Forbidden' })
    await expect(fetchPublicCompanySource('https://example.org', fixture)).rejects.toThrow('403')
  })
})
