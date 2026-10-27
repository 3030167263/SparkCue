import { describe, expect, it } from 'vitest'
import { createDataBackup, parseDataBackup } from '../src/shared/dataBackup'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { DEFAULT_PREPARATION_OPTIONS, type PreparationWorkspace } from '../src/shared/preparationWorkbench'

describe('逐题练习备份', () => {
  it('备份与恢复每次作答，并校验已保存总分', () => {
    const state = createDefaultState(), prompts = createPromptWorkspaceFromState(state, 1)
    const workspace = { schemaVersion: 1, options: DEFAULT_PREPARATION_OPTIONS, drafts: [], runs: [], practiceDrafts: [{ runId: 'run', questionId: 'Q1', questionText: '题目', answer: '作答原文', updatedAt: 1 }], practiceAttempts: [{ id: 'attempt', runId: 'run', question: { id: 'Q1', question: '题目' }, answer: '作答原文', createdAt: 1, updatedAt: 2, gradeModel: { providerId: 'custom', modelId: 'fast' }, answerModel: { providerId: 'custom', modelId: 'fast' }, grade: { phase: 'complete', result: { score: 40, dimensions: [
      { id: 'relevance', score: 10, reason: '相关。', evidenceQuote: '作答' }, { id: 'action', score: 10, reason: '有行动。', evidenceQuote: '作答' },
      { id: 'evidence', score: 10, reason: '有依据。', evidenceQuote: '作答' }, { id: 'expression', score: 10, reason: '表达清楚。', evidenceQuote: '作答' }
    ], strengths: [{ point: '回答了问题。', evidenceQuote: '作答' }], improvements: [], approach: ['先说明重点。'] } }, reference: { phase: 'complete', text: '参考回答。' } }] } as unknown as PreparationWorkspace
    const backup = createDataBackup(state, prompts, '0.5.20', 3, undefined, undefined, workspace)
    expect(parseDataBackup(JSON.parse(JSON.stringify(backup))).preparationWorkspace?.practiceAttempts?.[0].answer).toBe('作答原文')
    const invalid = structuredClone(backup); invalid.preparationWorkspace!.practiceAttempts![0].grade.result!.score = 99
    expect(() => parseDataBackup(invalid)).toThrow(/总分/u)
  })
})
