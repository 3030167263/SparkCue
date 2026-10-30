import type { GenerateAnswerRequest } from './types'
import { redactCredentialText } from './sourceQuality'

type Context = Pick<GenerateAnswerRequest, 'question' | 'candidateContext' | 'evidence' | 'actualDialogue'>
export interface SpokenEventScope {
  sourceId?: string
  id: string
  kind: 'project' | 'event'
  title: string
  aliases: string[]
  start: number
  end: number
  anchorStart: number
  anchorEnd: number
  anchorQuote: string
}

export function spokenSourceText(context: Context, id: string): string {
  if (id.startsWith('fact:')) return context.candidateContext?.facts[Number(id.slice(5)) - 1] ?? ''
  if (id.startsWith('evidence:')) return context.evidence[Number(id.slice(9)) - 1]?.quote ?? ''
  if (id.startsWith('turn:')) return context.actualDialogue?.turns.find(turn => turn.id === id.slice(5))?.text ?? ''
  if (id === 'current-explicit-correction') return context.question.split(/(?:请|再)(?:确认|回答)|[？?]/u)[0]
  return ''
}

/** Source syntax only. A title owns following sentences until the next
 * explicit title/event prefix. Blank lines do not invent a new project. */
export function spokenEventScopes(sourceId: string, source: string): SpokenEventScope[] {
  const anchors: Array<Omit<SpokenEventScope, 'id' | 'end'>> = []
  const boundaries: number[] = []
  const add = (match: RegExpMatchArray, rawTitle: string, kind: SpokenEventScope['kind']) => {
    const start = match.index! + (/^[。！？!?；;，,\n]/u.test(match[0]) ? 1 : 0)
    boundaries.push(start)
    if (rawTitle.length > 80 || redactCredentialText(match[0]) !== match[0] || /https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]+|(?:电话|邮箱|联系方式)[：:]/iu.test(rawTitle)) return
    const title = rawTitle.replace(/\s*[（(](?:简称|又称|英文名).*$/u, '').trim()
    if (!title) return
    const aliases = [...rawTitle.matchAll(/(?:简称|又称|英文名)[为：:\s]*[“"「《]?([^，,；;）)。」》”"\n]{1,40})/gu)].map(item => item[1].trim())
    anchors.push({ kind, title, aliases, start, anchorStart: start, anchorEnd: match.index! + match[0].length, anchorQuote: source.slice(start, match.index! + match[0].length) })
  }
  for (const match of source.matchAll(/(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(项目名称|项目|经历名称|活动名称)[：:][ \t]*([^。\n；;•]+)/gu)) add(match, match[2], match[1].startsWith('项目') ? 'project' : 'event')
  for (const match of source.matchAll(/(?:^|[。！？!?；;，,\n])[ \t]*(?:而|另外)?(?:我|本人)?在[“《「]?([^，,。！？!?；;\n]+?项目)[”》」]?(?:中|里|上)?[，,:：]/gu)) add(match, match[1], 'project')
  // PDF extraction may flatten a whole page. Require all three source cues:
  // title · role, a date range, and the first bullet. Do not infer an event
  // from a date or a name occurring inside a narrative sentence.
  for (const match of source.matchAll(/(?:^|\n|[ \t]{2,})([\p{L}\p{N}（）() _-]{2,80}?)\s*·\s*([^。；;•●\n]{2,40}?)\s+\d{4}[.年/-]\d{1,2}\s*[–—-]\s*(?:\d{4}[.年/-]\d{1,2}|至今)\s*(?=[•●])/gu)) {
    const title = match[1].replace(/^(?:项目经历|项目经验|实习经历|工作经历)\s+/u, '').trim()
    const offset = match[0].indexOf(title)
    const header = Object.assign([match[0].slice(offset)], { index: match.index! + offset }) as RegExpMatchArray
    const section = [...source.slice(0, match.index! + offset).matchAll(/项目经历|项目经验|实习经历|工作经历|教育背景|教育经历/gu)].at(-1)?.[0]
    if (section?.startsWith('教育')) { boundaries.push(header.index!); continue }
    add(header, title, section?.startsWith('项目') || title.endsWith('项目') ? 'project' : 'event')
  }
  anchors.sort((a, b) => a.start - b.start)
  const sections = [...source.matchAll(/(?:^|\n|[ \t]{2,})[ \t]*(?:#{1,6}[ \t]*)?(?:个人信息|个人概况|教育背景|教育经历|工作经历|实习经历|项目经历|项目经验|技能专长|专业技能|奖项与证书)(?=[：:\s]|$)/gu)].map(match => match.index!)
  const stops = [...boundaries, ...sections].sort((a, b) => a - b)
  return anchors.map(anchor => ({ ...anchor, sourceId, id: `${sourceId}:${anchor.start}`, end: stops.find(start => start > anchor.start) ?? source.length }))
}

/** The relationship is an explicit source heading/prefix, not a model guess. */
export function contextualSpokenFact(text: string, scope: SpokenEventScope, title = scope.title): string {
  return `在${title}${scope.kind === 'project' && !title.endsWith('项目') ? '项目' : ''}中，${text}`
}

export function namesSpokenEvent(question: string, scope: SpokenEventScope): boolean {
  const normalized = (name: string) => name.replace(/项目$/u, '').trim()
  return [scope.title, ...scope.aliases].some(name => {
    const word = normalized(name)
    if (!word || (word.length === 1 && !question.includes(`${word}项目`))) return false
    if (/^[A-Za-z0-9_-]+$/u.test(word)) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
      return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`, 'iu').test(question)
    }
    return question.includes(word)
  })
}
