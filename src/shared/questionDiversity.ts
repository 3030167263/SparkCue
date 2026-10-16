export interface QuestionDuplicateFinding { index: number; comparedIndex?: number; historical?: boolean; question: string; previous: string; reason: string }
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
export function normalizeQuestion(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/^(?:第?[一二三四五六七八九十\d]+题|[^：:]{0,10}合成题|题目\d*)[：:.、\s]*/u, '')
    .replace(/如何|怎么|怎样/gu, '如何').replace(/介绍一下|讲讲|谈谈|说说/gu, '说明').replace(/[\p{P}\p{S}\s]/gu, '')
}
export function questionTaskFingerprint(text: string, focusTerms: string[] = []): string {
  let value = normalizeQuestion(text)
  for (const term of [...new Set(focusTerms)].filter((item) => item.length >= 2).sort((a, b) => b.length - a.length)) {
    const normalized = normalizeQuestion(term)
    if (normalized.length >= 2) value = value.replace(new RegExp(escape(normalized), 'gu'), '考察方向')
  }
  return value.replace(/请你|能否|可否|请/gu, '').replace(/拆解|诊断|定位/gu, '分析').replace(/核对|核实/gu, '核验').replace(/安排下一步|制定后续计划/gu, '安排后续')
}
function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (Math.min(a.length, b.length) < 16 || Math.min(a.length, b.length) / Math.max(a.length, b.length) < .7) return 0
  const grams = (text: string) => new Set(Array.from({ length: text.length - 2 }, (_, index) => text.slice(index, index + 3)))
  const left = grams(a), right = grams(b)
  return 2 * [...left].filter((item) => right.has(item)).length / (left.size + right.size)
}
/** Conservative detector, not a claim of perfect semantic equivalence. Suspects
 * get one model-assisted rewrite; a still-similar result is never called new. */
export function findQuestionDuplicates(questions: string[], history: string[], focusTerms: string[] = []): QuestionDuplicateFinding[] {
  const fingerprints = questions.map((text) => questionTaskFingerprint(text, focusTerms))
  const historical = history.map((text) => ({ text, normalized: normalizeQuestion(text), task: questionTaskFingerprint(text, focusTerms) }))
  const findings: QuestionDuplicateFinding[] = []
  for (let index = 0; index < questions.length; index++) {
    const normalized = normalizeQuestion(questions[index])
    const within = questions.findIndex((text, other) => other < index && (normalizeQuestion(text) === normalized || similarity(fingerprints[index], fingerprints[other]) >= .90))
    if (within >= 0) { findings.push({ index, comparedIndex: within, question: questions[index], previous: questions[within], reason: '同批题干或作答任务骨架高度相似；不能只替换考察点。' }); continue }
    const old = historical.find((item) => item.normalized === normalized || similarity(item.task, fingerprints[index]) >= .90)
    if (old) findings.push({ index, historical: true, question: questions[index], previous: old.text, reason: '与本项目历史题干或作答任务骨架高度相似。' })
  }
  return findings
}
