import { app } from 'electron'
import path from 'node:path'
import { QuestionBankRepository } from './questionBankRepository'

let repository: QuestionBankRepository | undefined

/** Lazy: no existing user file is touched until the question-bank feature is used. */
export function localQuestionBank(): QuestionBankRepository {
  return repository ??= new QuestionBankRepository(path.join(app.getPath('userData'), 'question-bank.json'))
}
