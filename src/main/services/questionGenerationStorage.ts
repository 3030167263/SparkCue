import { QuestionGenerationService } from './questionGeneration'
import { localQuestionBank } from './questionBankStorage'
import { getSecret, loadState } from './storage'

let service: QuestionGenerationService | undefined
/** One bank and one in-flight/cancellation registry shared by both entries. */
export function localQuestionGeneration(): QuestionGenerationService {
  return service ??= new QuestionGenerationService({ loadState, getSecret, repository: localQuestionBank() })
}
