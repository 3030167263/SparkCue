import { QuestionGenerationService } from './questionGeneration'
import { localQuestionBank } from './questionBankStorage'
import { getSecret, loadState } from './storage'
import { app } from 'electron'

let service: QuestionGenerationService | undefined
let servicePath: string | undefined
/** One bank and one in-flight/cancellation registry shared by both entries. */
export function localQuestionGeneration(): QuestionGenerationService {
  const currentPath = app.getPath('userData')
  if (!service || servicePath !== currentPath) { servicePath = currentPath; service = new QuestionGenerationService({ loadState, getSecret, repository: localQuestionBank() }) }
  return service
}
