import type { IpcMain } from 'electron'
import type { QuestionGenerationInput } from '../../shared/questionGeneration'
import { localQuestionGeneration } from './questionGenerationStorage'
import { runAiOperation } from './aiTasks'

/** Main resolves identifiers through the validated service; never accepts a
 * renderer-authored Prompt, facts, model parameters or full workspace. */
export function registerQuestionGenerationIpc(ipc: Pick<IpcMain, 'handle'>): void {
  ipc.handle('questions:preview', (_event, input: QuestionGenerationInput) => localQuestionGeneration().preview(input))
  ipc.handle('questions:generate', (event, input: QuestionGenerationInput) => runAiOperation('questions', () => localQuestionGeneration().generate(input, (progress) => {
    if (!event.sender.isDestroyed()) event.sender.send('questions:progress', progress)
  }), input.requestId))
  ipc.handle('questions:cancel', (_event, requestId: unknown) => {
    if (typeof requestId !== 'string' || !/^[\w-]{1,128}$/u.test(requestId)) throw new Error('出题请求编号无效。')
    localQuestionGeneration().cancel(requestId)
  })
}
