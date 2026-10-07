import { app } from 'electron'
import path from 'node:path'
import { QuestionBankRepository } from './questionBankRepository'

let repository: QuestionBankRepository | undefined
let repositoryPath: string | undefined

/** Lazy: no existing user file is touched until the question-bank feature is used. */
export function localQuestionBank(): QuestionBankRepository {
  const currentPath = path.join(app.getPath('userData'), 'question-bank.json')
  if (!repository || repositoryPath !== currentPath) { repositoryPath = currentPath; repository = new QuestionBankRepository(currentPath) }
  return repository
}
