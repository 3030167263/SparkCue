import { randomUUID } from 'node:crypto'
import { historyBankEntry, historyBankQuestions, historyQuestionKey, type HistoryQuestionRef } from '../../shared/questionBankHistory'
import type { PersistedState } from '../../shared/types'
import type { QuestionBankRepository } from './questionBankRepository'
import { containsCredentialText } from '../../shared/sourceQuality'

const idValid = (id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()) && id.length <= 160 && !containsCredentialText(id)
export class QuestionBankService {
  constructor(private readonly deps: { repository: QuestionBankRepository; loadState(): Promise<PersistedState>; assertAvailable(): void }) {}
  async load() { this.deps.assertAvailable(); return this.deps.repository.load() }
  async favorite(id: unknown, favorite: unknown): Promise<void> {
    this.deps.assertAvailable()
    if (!idValid(id) || typeof favorite !== 'boolean') throw new Error('收藏参数无效。')
    await this.deps.repository.favorite(id, favorite)
  }
  async remove(id: unknown): Promise<void> {
    this.deps.assertAvailable()
    if (!idValid(id)) throw new Error('题目编号无效。')
    await this.deps.repository.remove(id)
  }
  async history() { this.deps.assertAvailable(); return historyBankQuestions(await this.deps.loadState()) }
  async enroll(refs: HistoryQuestionRef[]): Promise<string[]> {
    this.deps.assertAvailable()
    if (!Array.isArray(refs) || !refs.length || refs.length > 60 || refs.some((ref) => !ref || typeof ref !== 'object' || Object.keys(ref).some((key) => !['kind', 'sessionId', 'questionId'].includes(key)) || !['directed', 'simulation', 'formal'].includes(ref.kind) || !idValid(ref.sessionId) || !idValid(ref.questionId)) || new Set(refs.map(historyQuestionKey)).size !== refs.length) throw new Error('请选择 1～60 道不同的历史问题；不接收前端提交的题目正文。')
    const detached = structuredClone(refs)
    const current = await this.history()
    const items = detached.map((ref) => current.find((item) => historyQuestionKey(item) === historyQuestionKey(ref)))
    if (items.some((item) => !item)) throw new Error('所选历史问题已改变、未作答或没有可追溯来源，请刷新后重选。')
    const resolved = items.map((item) => item!)
    const fingerprint = JSON.stringify(resolved)
    return this.deps.repository.add(resolved.map((item) => historyBankEntry(item, `bank-question-${randomUUID()}`, Date.now())), async () => {
      this.deps.assertAvailable()
      const latest = await this.history()
      if (JSON.stringify(detached.map((ref) => latest.find((item) => historyQuestionKey(item) === historyQuestionKey(ref)))) !== fingerprint) throw new Error('历史记录在收录期间改变，题库未修改。')
    })
  }
}
