import { spokenFactForm } from './spokenGrammar'
import { hasOwnActionHead } from './spokenFactSyntax'

// Count measures only. Dates, durations, money, percentages and conversions
// belong to different fields. Longer units precede their one-character suffix.
export const COUNT_UNITS = ['人次', '批次', '条', '份', '个', '位', '人', '项', '次', '张', '台', '套', '组', '家', '件', '页', '门', '种', '款', '单', '篇', '本', '场', '处', '笔'] as const
const units = COUNT_UNITS.join('|')
const digits = '0-9零〇一二两三四五六七八九十百千万亿'
const questionField = new RegExp(`(?:多少|几)\\s*(${units})([^，,。！？?；;\\s]*)`, 'u')
const amount = '(?:\\d+|[零〇一二两三四五六七八九十百千万亿]+)'
const sourceField = new RegExp(`^([^${digits}]+?)(${amount})(${units})(.*)$`, 'u')
const splitNumber = new RegExp(`[${digits}][\\s，,；;]+(?=[${digits}])`, 'u')
const additionalNumber = new RegExp(`${amount}(?:${units})`, 'u')
const words = new Intl.Segmenter('zh', { granularity: 'word' })

export function askedLiteralCount(question: string): { unit: string; object: string } | undefined {
  const match = question.match(questionField)
  return match ? { unit: match[1], object: match[2].replace(/(?:呢|吗|呀|啊)$/u, '') } : undefined
}

/** Read one literal owned count. The source predicate and measure must remain
 * unchanged; this is not a conversion or a guess about an implied total. */
export function personalLiteralCount(base: string): { predicate: string; value: string; unit: string; object: string } | undefined {
  if (!/^我(?!们)/u.test(base) || !hasOwnActionHead(base) || splitNumber.test(base)
    || /可能|大概|大约|不确定|假设|计划|至少|最多|不超过|约为|左右|上下|以上|以下/u.test(base)
    || /[-+]\s*\d|\d\.\d|[%％]/u.test(base)) return
  const form = spokenFactForm(base).replace(/^实际/u, '')
  if (/^(?:没有|从未|未|不曾|不是)/u.test(form)) return
  const match = form.match(sourceField)
  if (!match || additionalNumber.test(match[4]) || /[一二两三四五六七八九]{2}/u.test(match[2])) return
  const qualifier = [...words.segment(match[1])].filter(word => word.isWordLike).at(-1)?.segment
  if (qualifier && ['约', '近', '将近', '接近', '超过', '不足', '近乎'].includes(qualifier)) return
  return { predicate: match[1], value: match[2], unit: match[3], object: match[4] }
}
