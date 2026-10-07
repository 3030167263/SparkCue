import { describe, expect, it } from 'vitest'
import { createDataBackup, parseDataBackup, serializeDataBackup } from '../src/shared/dataBackup'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { addBankQuestions, createQuestionBank, type QuestionBankEntry } from '../src/shared/questionBank'

const NOW = 1_900_000_000_000
function backupWithBank() {
  const state = structuredClone(createDefaultState())
  const workspace = createPromptWorkspaceFromState(state, NOW)
  const entry: QuestionBankEntry = { id: 'shared-one', text: '如果面对新业务，你会如何验证解决方案？', questionType: 'business-case', direction: '问题分析', dimensionLabels: ['决策依据'], scope: 'general', company: '', role: '', origins: [{ kind: 'manual', company: '', role: '' }], favorite: true, createdAt: NOW, updatedAt: NOW }
  const bank = addBankQuestions(createQuestionBank(NOW), [entry], NOW).bank
  return { state, workspace, bank, backup: createDataBackup(state, workspace, '0.5.6', NOW, bank) }
}
describe('兼容共享题库的完整备份', () => {
  it('保存题目、收藏、来源和清单，序列化恢复后与原库一致且互不别名', () => {
    const f = backupWithBank(), restored = parseDataBackup(JSON.parse(serializeDataBackup(f.backup)))
    expect(restored.questionBank).toEqual(f.bank)
    expect(restored.manifest.questionBankSchemaVersion).toBe(1)
    expect(restored.manifest.counts.questionBankEntries).toBe(1)
    expect(restored.manifest.counts.questionGenerationBatches).toBe(0)
    f.backup.questionBank!.entries[0].text = '编辑备份不能改写原库'
    expect(f.bank.entries[0].text).not.toContain('编辑备份')
  })
  it('旧版格式没有题库时保持缺省，不捏造空库以覆盖现有题目', () => {
    const f = backupWithBank(), old = createDataBackup(f.state, f.workspace, '0.5.5', NOW)
    expect(parseDataBackup(JSON.parse(serializeDataBackup(old))).questionBank).toBeUndefined()
  })
  it.each(['missing', 'count', 'schema', 'invalid-entry'] as const)('%s 不一致拒绝恢复，而不是悄悄忽略题库', (problem) => {
    const { backup } = backupWithBank()
    if (problem === 'missing') delete backup.questionBank
    if (problem === 'count') backup.manifest.counts.questionBankEntries = 99
    if (problem === 'schema') backup.manifest.questionBankSchemaVersion = 2
    if (problem === 'invalid-entry') backup.questionBank!.entries[0].text = ''
    expect(() => parseDataBackup(backup)).toThrow()
  })
  it('题库包含凭据或旧答案字段不能混入完整业务备份', () => {
    const f = backupWithBank()
    f.bank.entries[0].text = `API Key: sk-${'syntheticonly'.repeat(3)}`
    expect(() => createDataBackup(f.state, f.workspace, '0.5.6', NOW, f.bank)).toThrow()
    const second = backupWithBank()
    Object.assign(second.bank.entries[0], { actualAnswer: '不属于题库' })
    expect(() => createDataBackup(second.state, second.workspace, '0.5.6', NOW, second.bank)).toThrow()
  })
})
