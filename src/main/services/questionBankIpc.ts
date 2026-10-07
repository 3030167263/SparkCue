import type { IpcMain } from 'electron'
import { localQuestionGeneration } from './questionGenerationStorage'
import { localQuestionBank } from './questionBankStorage'
import { QuestionBankService } from './questionBankService'
import { loadState } from './storage'

export function registerQuestionBankIpc(ipc: Pick<IpcMain, 'handle'>): void {
  const bank = () => new QuestionBankService({ repository: localQuestionBank(), loadState, assertAvailable: () => localQuestionGeneration().assertAvailable() })
  ipc.handle('question-bank:load', () => bank().load())
  ipc.handle('question-bank:favorite', (_event, id, favorite) => bank().favorite(id, favorite))
  ipc.handle('question-bank:remove', (_event, id) => bank().remove(id))
  ipc.handle('question-bank:history', () => bank().history())
  ipc.handle('question-bank:enroll', (_event, refs) => bank().enroll(refs))
}
