import { hasUnsourcedPersonalClaim } from './sourceQuote'
import type { SpokenEventScope } from './spokenEvents'

const HISTORICAL = /^(?:(?:但|不过|而|所以)[，,\s]*)?(?:当时|那时|以前|过去|曾经|去年|前年|之前|此前|一直|平时|每次|经常)/u
const CURRENT = /^(?:(?:但|不过|而)[，,\s]*)?(?:现在|目前|如今|如果|假如|假设)/u
const ACTION = '(?:负责|参与|主导|带领|推动|整理|提交|提供|协调|管理|访谈|调研|制作|分析|建立|开发|上线|完成)'
const PAST_ACTION = new RegExp(`^(?:(?:当时|那时|以前|过去|曾经|去年|前年|之前|此前)[，,\\s]*(?:主要|独立|亲自)?${ACTION}|(?:主要|独立|亲自)?${ACTION}(?:了|过))`, 'u')
const HEAD = /我((?:(?:也|更|很|比较|首先|先|可能|暂时|目前|现在|就|仍然|仍))*?(?:不(?:太|完全|一定)?|并不|未必)?)(同意|认同|赞同|理解|认为|觉得|建议|倾向(?:于)?|愿意|希望|会|可以|打算|计划|准备先|想先)/gu
const CAPABILITY = /^(?:说)?(?:Python|JavaScript|Java|SQL|C\+\+|英语|日语|法语|德语|(?:\d+|[一二三四五六七八九十两几]+)(?:种|门|项))/iu
// A job preference is personal information, even in future tense. Ordinary
// technical proposals and cooperation in this conversation remain viewpoints.
const CAREER_INTENT = /我(?:也|更|很|比较|首先|先|可能|暂时|目前|现在|就|仍然|仍|非常|特别|一直|确实|真心)*(?:不(?:太|完全|一定)?|并不|未必)?(?:希望|想|愿意|期待)(?:能|能够|有机会)?(?:加入|进入|入职|留在|(?:在|来|到)(?:贵司|贵公司|这家公司|贵团队|贵部门))/u

/** A completed project/team outcome is still personal history when I is
 * omitted. Only explicit outcome syntax is recognized, not semantic overlap.
 * Call after exact source verification, so sourced decisions/results remain. */
export function requiresEventOutcomeSource(text: string, events: SpokenEventScope[], personalHistory: boolean): boolean {
  if (/^(?:(?:我的理解是|我认为)[，,\s]*)?(?:如果|假设|假如|通常|一般而言|例如|举例来说)/u.test(text)) return false
  const names = [...new Set(events.flatMap(event => [event.title, ...event.aliases]).filter(name => name.length >= 2))]
  const escaped = names.map(name => name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).map(name => /^[A-Za-z0-9_-]+$/u.test(name) ? `(?<![A-Za-z0-9_-])${name}(?![A-Za-z0-9_-])` : name)
  const actors = [...escaped, ...(personalHistory ? ['(?:该|这个|本)?项目', '团队', '经理', '主管', '负责人'] : [])]
  if (!actors.length) return false
  const actor = `(?:${actors.join('|')})(?:项目)?(?:已经|最终|随后|后来|实际|累计|顺利|成功|仍|还|已)*`
  const completed = '(?:完成|实现|取得|提升|提高|增长|降低|减少|节省|上线|交付|决定|负责|主导|带领)'
  const pattern = new RegExp(`${actor}(?:(?:没有|并未|未能|没能|不曾|从未)${completed}|${completed}(?:了|过|\\d|[一二三四五六七八九十两百千万]|首轮|第[一二三四五六七八九十\\d]+轮))`, 'gu')
  // A concrete third-person action is history too when answering personal
  // experience. It must not become general knowledge merely by omitting 我.
  const detailPattern = new RegExp(`${actor}(?:没有|并未|未能|没能|不曾|从未)?(?:核对|维护|记录|复核|整理|校验|提交|测试|访谈)(?:的是|了|过|\\d|[一二三四五六七八九十两])`, 'gu')
  for (const match of [...text.matchAll(pattern), ...text.matchAll(detailPattern)]) {
    const before = text.slice(0, match.index).split(/[，,；;]/u).at(-1) ?? ''
    const after = text.slice(match.index! + match[0].length).split(/[，,；;。]/u)[0]
    if (/(?:会|可以|打算|计划|准备)(?:请|让|由|和|与|跟)$/u.test(before)) continue
    // Asking which value to verify is not asserting a completed value. This
    // exception belongs to this relation, not every later comma in the line.
    if (/我(?:会|可以)(?:先)?(?:确认|核对|检查|了解|询问)/u.test(before) && (/是否|有没有/u.test(before) || /^(?:多少|几|哪些|什么)/u.test(after))) continue
    return true
  }
  return false
}

/** Keep the assertion after a viewpoint/modal head intact. Each subsequent
 * personal assertion and omitted-subject past clause is still checked. This
 * does not make an entire sentence safe merely because it begins 我认为. */
export function inspectSpokenPerspective(text: string, frame: 'current' | 'prospective' = 'current'): { checkedText: string; requiresPersonalSource: boolean } {
  let historical = false, historicalClaim = CAREER_INTENT.test(text)
  let checkedText = text.split(/([，,；;])/u).map(clause => {
    if (/^[，,；;]$/u.test(clause)) return clause
    const current = clause.trim()
    if (CURRENT.test(current)) historical = false
    else if (HISTORICAL.test(current)) historical = true
    if (PAST_ACTION.test(current)) historicalClaim = true
    if (historical && /我|本人/u.test(current)) historicalClaim = true
    // A typed future task supplies the omitted modal in 我先核对. It does not
    // supply a past event, skill or result. Keep those assertions for the
    // ordinary source checks, including later clauses in this sentence.
    const scoped = frame === 'prospective' && !historical ? clause
      .replace(/我(?=先(?:看|查|核对|检查|确认|整理|收集|比较|记录|分析|询问|验证|判断)(?!了|过))/gu, '拟采用的方法')
      .replace(/我(?:才|就)能(?=判断|确认|决定|区分|看清|确定|知道)/gu, '达到条件后才能') : clause
    return scoped.replace(HEAD, (whole, _adverb: string, mode: string, offset: number) => {
      const remainder = scoped.slice(offset + whole.length)
      if (historical || mode === '会' && CAPABILITY.test(remainder)) {
        historicalClaim ||= historical
        return whole
      }
      return mode === '同意' || /认同|赞同|理解|认为|觉得|建议|倾向/u.test(mode) ? '当前看法' : '拟采用的方法'
    })
  }).join('')
  checkedText = checkedText.replace(/我(?:自己)?的(?:结论|观点|看法|理解|判断|建议|思路|体会|感受)(?:是|在于)?/gu, '结论')
    .replace(/我(?=对[^，,。！？!?；;\n]{1,60}的(?:理解|看法|判断|认识|建议))/gu, '')
    .replace(/我(?=把[^，,。！？!?；;\n]{1,60}(?:理解为|看作|视为))/gu, '')
    .replace(/我(?=是(?:这样|这么)(?:理解|考虑|看待))/gu, '')
    .replace(/(?:如果|假如|假设)(?:由|让|换(?:成)?|交给)?我(?:来)?(?:处理|负责|设计|做|解决|推荐|选择|判断)/gu, '如果采用这种方案')
    .replace(/我(?:更|比较)?(?:关注|关心|看重|在意|倾向(?:于)?)/gu, '当前关注')
  return { checkedText, requiresPersonalSource: historicalClaim || hasUnsourcedPersonalClaim(checkedText) }
}
