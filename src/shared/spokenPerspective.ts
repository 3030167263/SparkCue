import { hasUnsourcedPersonalClaim } from './sourceQuote'

const HISTORICAL = /^(?:(?:但|不过|而|所以)[，,\s]*)?(?:当时|那时|以前|过去|曾经|去年|前年|之前|此前|一直|平时|每次|经常)/u
const CURRENT = /^(?:(?:但|不过|而)[，,\s]*)?(?:现在|目前|如今|如果|假如|假设)/u
const ACTION = '(?:负责|参与|主导|带领|推动|整理|提交|提供|协调|管理|访谈|调研|制作|分析|建立|开发|上线|完成)'
const PAST_ACTION = new RegExp(`^(?:(?:当时|那时|以前|过去|曾经|去年|前年|之前|此前)[，,\\s]*(?:主要|独立|亲自)?${ACTION}|(?:主要|独立|亲自)?${ACTION}(?:了|过))`, 'u')
const HEAD = /我((?:(?:也|更|很|比较|首先|先|可能|暂时|目前|现在))*?(?:不(?:太|完全|一定)?|并不|未必)?)(同意|认同|赞同|理解|认为|觉得|建议|倾向(?:于)?|愿意|希望|会|可以|打算|计划|准备先|想先)/gu
const CAPABILITY = /^(?:说)?(?:Python|JavaScript|Java|SQL|C\+\+|英语|日语|法语|德语|(?:\d+|[一二三四五六七八九十两几]+)(?:种|门|项))/iu

/** Keep the assertion after a viewpoint/modal head intact. Each subsequent
 * personal assertion and omitted-subject past clause is still checked. This
 * does not make an entire sentence safe merely because it begins 我认为. */
export function inspectSpokenPerspective(text: string): { checkedText: string; requiresPersonalSource: boolean } {
  let historical = false, historicalClaim = false
  let checkedText = text.split(/([，,；;])/u).map(clause => {
    if (/^[，,；;]$/u.test(clause)) return clause
    const current = clause.trim()
    if (CURRENT.test(current)) historical = false
    else if (HISTORICAL.test(current)) historical = true
    if (PAST_ACTION.test(current)) historicalClaim = true
    if (historical && /我|本人/u.test(current)) historicalClaim = true
    return clause.replace(HEAD, (whole, _adverb: string, mode: string, offset: number) => {
      const remainder = clause.slice(offset + whole.length)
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
