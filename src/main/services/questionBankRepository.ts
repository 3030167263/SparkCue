import path from 'node:path'
import { addBankQuestions, createQuestionBank, removeBankQuestion, saveBankBatch, setBankFavorite, validateQuestionBank, type QuestionBankEntry, type QuestionBankWorkspace, type QuestionGenerationBatch } from '../../shared/questionBank'
import { DurableJsonStore, type DurableWriteStage } from './durableJsonStore'

/** Independent storage; mutations read the latest file inside one serialized transaction. */
export class QuestionBankRepository {
  private readonly store: DurableJsonStore<QuestionBankWorkspace>
  private mutations: Promise<void> = Promise.resolve()

  constructor(filePath: string, private readonly options: { now?: () => number; onWriteStage?: (stage: DurableWriteStage) => void | Promise<void> } = {}) {
    this.store = new DurableJsonStore({
      filePath,
      backupDirectory: path.join(path.dirname(filePath), 'data-backups', 'question-bank'),
      backupPrefix: 'question-bank',
      now: options.now,
      onWriteStage: options.onWriteStage,
      normalize(raw) {
        validateQuestionBank(raw)
        return { value: raw, schemaVersion: 1, sourceVersion: 1, migrated: false }
      },
      serialize(value) { validateQuestionBank(value); return JSON.stringify(value, null, 2) }
    })
  }

  private async readCurrent(): Promise<QuestionBankWorkspace> {
    return (await this.store.load())?.value ?? createQuestionBank(this.options.now?.() ?? Date.now())
  }

  async load(): Promise<QuestionBankWorkspace> {
    await this.mutations
    // A missing new bank is empty. A damaged or future-version bank is an error,
    // never a reason to replace the user's existing file with an empty one.
    return this.readCurrent()
  }

  private mutate<T>(operation: (current: QuestionBankWorkspace, now: number) => { bank: QuestionBankWorkspace; result: T }, beforeCommit?: () => Promise<void>): Promise<T> {
    const task = this.mutations.then(async () => {
      const current = await this.readCurrent()
      const next = operation(current, this.options.now?.() ?? Date.now())
      validateQuestionBank(next.bank)
      await beforeCommit?.()
      await this.store.save(next.bank)
      return next.result
    })
    this.mutations = task.then(() => undefined, () => undefined)
    return task
  }

  async add(candidates: QuestionBankEntry[]): Promise<string[]> {
    return this.mutate((current, now) => {
      const next = addBankQuestions(current, candidates, now)
      return { bank: next.bank, result: next.entryIds }
    })
  }

  /** New batch and deduplicated entries commit together, never an orphan cache. */
  async recordGeneration(candidates: QuestionBankEntry[], batch: Omit<QuestionGenerationBatch, 'entryIds'>, beforeCommit?: () => Promise<void>): Promise<string[]> {
    return (await this.recordGenerationEntries(candidates, batch, beforeCommit)).map((entry) => entry.id)
  }

  /** Return the actual deduplicated entries from this transaction, including
   * concurrent favorites and provenance; never rebuild them from a stale read. */
  async recordGenerationEntries(candidates: QuestionBankEntry[], batch: Omit<QuestionGenerationBatch, 'entryIds'>, beforeCommit?: () => Promise<void>): Promise<QuestionBankEntry[]> {
    return this.mutate((current, now) => {
      const next = addBankQuestions(current, candidates, now)
      return { bank: saveBankBatch(next.bank, { ...batch, entryIds: next.entryIds }, now), result: next.entryIds.map((id) => structuredClone(next.bank.entries.find((entry) => entry.id === id)!)) }
    }, beforeCommit)
  }

  async favorite(id: string, favorite: boolean): Promise<void> {
    return this.mutate((current, now) => ({ bank: setBankFavorite(current, id, favorite, now), result: undefined }))
  }

  async remove(id: string): Promise<void> {
    return this.mutate((current, now) => ({ bank: removeBankQuestion(current, id, now), result: undefined }))
  }
}
