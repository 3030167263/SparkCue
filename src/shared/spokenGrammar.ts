const words = new Intl.Segmenter('zh', { granularity: 'word' })
const forms = new Map<string, string>()

/** Surface grammar only. Do not merge numeric tokens or delete characters
 * inside lexical words such as 了解, 通过, 超过. No semantic similarity. */
export function spokenFactForm(value: string): string {
  const cached = forms.get(value)
  if (cached !== undefined) return cached
  const grammatical = [...words.segment(value)].filter(part => part.segment !== '了' && part.segment !== '过').map(part => part.segment).join('')
  const result = grammatical
    // List introductions are presentation syntax. They do not establish a
    // count or a new action; only the remaining exact source fact can pass.
    .replace(/^我(?:具体|主要|实际|亲手|亲自)?(?:(?:做的|负责的)(?:工作|部分)?是|做|负责)(?:[一二三四五六七八九十两]|\d+)(?:块|部分|项|件事)[：:]\s*/u, '')
    .replace(/^(?:一|二|三|四|五|六|七|八|九|十)是/u, '')
    .replace(/(?<=\d)[\s，,；;]+(?=\d)/gu, '\u0000')
    .replace(/[。！？!?，,；;：:\s]/gu, '')
    .replace(/^(?:具体来说|这部分|其中|另外|并且|同时|并|也)/u, '')
    .replace(/^(?:我主要是|我主要|我是|我)/u, '').replace(/的(?:工作|任务)(?:是)?/u, '')
    .replace(/^(?:也|还|并|另外)/u, '')
  if (forms.size >= 512) forms.clear()
  forms.set(value, result)
  return result
}

/** Check the complete display unit, before adding terminal punctuation. */
export function incompleteSpokenClause(text: string, question: string): boolean {
  const core = text.replace(/[。！？!?\s]+$/gu, '')
  if (/自我介绍|介绍(?:一下|下)?(?:你)?自己/u.test(question) && /^[^，,。！？!?；;]{1,24}专业$/u.test(core) && !/需要|要求|应当|应该|必须|很|更|非常|显得|变得|是/u.test(core)) return true
  if (/[，,；;：:]$/u.test(core)) return true
  const last = [...words.segment(core)].filter(part => part.isWordLike).at(-1)?.segment
  // ICU can split “实时/超时” as two single characters. These are lexical
  // values, not the temporal-clause suffix, even when the final token is 时.
  const lexicalTime = /(?:实时|超时|延时|耗时|费时|工时|计时|限时|临时|准时|及时|按时|历时|平时|同时|随时)$/u.test(core)
  if ((last === '时' && !lexicalTime) || /(?:的时候|期间|之时|之前|之后|情况下|前提下|的话|所以|因为|以及|但是|然而|接下来)$/u.test(core)) return true
  // A bare cause can answer “why”, but cannot be an introduction's lost main clause.
  if (/^因为/u.test(core) && !/[，,]/u.test(core) && !/为什么|原因|为何/u.test(question)) return true
  return false
}

/** An omitted “I” must not turn a continuation of personal history into
 * general knowledge. Explicit future conditions remain available. */
export function implicitPersonalContinuation(text: string, afterFact: boolean): boolean {
  if (!afterFact || /^(?:如果|假设|假如|我会|我可以|我打算|我的(?:理解|看法|判断)|一般而言|通常来说)/u.test(text)) return false
  if (/^(?:做的|负责的)(?:也)?(?:就)?是(?:先|把|将|按|用|负责|参与|协助)/u.test(text)) return true
  return /^(?:也是|还是|也|还|当时|那时|随后|后来|目前|现在|以前|过去|曾经|一直|平时|一向|经常)(?:主要|也|还|都|是)?(?:先|把|将|按|用|会|习惯|负责|参与|协助|主导|推动|维护|整理)/u.test(text)
}
