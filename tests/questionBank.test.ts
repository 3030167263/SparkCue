import { describe, expect, it } from 'vitest'
import { addBankQuestions, bankAdaptationSeed, cachedBankQuestions, createQuestionBank, questionBankKey, removeBankQuestion, requiresQuestionAdaptation, saveBankBatch, searchBankQuestions, setBankFavorite, validateQuestionBank, type QuestionBankEntry, type QuestionGenerationBatch } from '../src/shared/questionBank'

const NOW = 1_900_000_000_000
function entry(id = 'question-one', patch: Partial<QuestionBankEntry> = {}): QuestionBankEntry {
  return { id, text: '你如何比较 C++ 与 C# 方案？', questionType: 'professional-depth', direction: '技术取舍', dimensionLabels: ['思考与决策'], scope: 'role', company: '星云', role: '工程师',
    origins: [{ kind: 'model', company: '星云', role: '工程师', projectId: 'project-one', snapshotId: 'snapshot-one', providerId: 'mock', model: 'mock' }], favorite: false, createdAt: NOW, updatedAt: NOW, ...patch }
}
function bank() { return addBankQuestions(createQuestionBank(NOW), [entry()], NOW).bank }
function batch(patch: Partial<QuestionGenerationBatch> = {}): QuestionGenerationBatch {
  return { id: 'batch-one', contextKey: 'context-snapshot-one', projectId: 'project-one', snapshotId: 'snapshot-one', kind: 'model', providerId: 'mock', model: 'mock', promptVersion: 'questions-v1', entryIds: ['question-one'], createdAt: NOW, ...patch }
}

describe('共享题库基础，不提前接入出题或历史', () => {
  it('新库独立为空，不读取或自动收录历史问答', () => {
    const initial = createQuestionBank(NOW)
    expect(initial).toEqual({ schemaVersion: 1, entries: [], batches: [], updatedAt: NOW })
    expect(() => validateQuestionBank(initial)).not.toThrow()
  })
  it('只合并格式重复题，保留多来源、收藏和原始时间，不改变输入', () => {
    const original = bank()
    const duplicate = entry('question-two', { text: '  你如何比较 C++ 与 C# 方案?  ', favorite: true, origins: [{ kind: 'local-explicit', company: '辰光', role: '工程师', projectId: 'project-two', snapshotId: 'snapshot-two' }] })
    const result = addBankQuestions(original, [duplicate], NOW + 1)
    expect(result.entryIds).toEqual(['question-one'])
    expect(result.bank.entries).toHaveLength(1)
    expect(result.bank.entries[0]).toMatchObject({ favorite: true, createdAt: NOW, updatedAt: NOW + 1 })
    expect(result.bank.entries[0].origins).toHaveLength(2)
    expect(original.entries[0].favorite).toBe(false)
    expect(original.entries[0].origins).toHaveLength(1)
  })
  it('不因删除编程符号或不同公司适用范围误合并题目', () => {
    expect(questionBankKey(entry())).not.toBe(questionBankKey(entry('other', { text: '你如何比较 C 与 C 方案？' })))
    const one = entry('one', { scope: 'company-role' }), two = entry('two', { scope: 'company-role', company: '辰光' })
    expect(addBankQuestions(createQuestionBank(NOW), [one, two], NOW).bank.entries).toHaveLength(2)
  })
  it('同编号不同题目拒绝，不修改旧题', () => {
    const original = bank()
    expect(() => addBankQuestions(original, [entry('question-one', { text: '请说明如何测试产品。' })], NOW + 1)).toThrow('编号冲突')
    expect(original.entries[0].text).toBe(entry().text)
  })
  it('可按题目、方向、公司、岗位、题型、收藏查找', () => {
    const saved = setBankFavorite(bank(), 'question-one', true, NOW + 1)
    expect(searchBankQuestions(saved, { text: '技术 思考', favoriteOnly: true, role: '工程师', company: '星云', questionType: 'professional-depth' })).toHaveLength(1)
    expect(searchBankQuestions(saved, { questionType: 'motivation' })).toHaveLength(0)
    expect(searchBankQuestions(saved, { company: '不存在' })).toHaveLength(0)
    expect(bank().entries[0].favorite).toBe(false)
    const searchResults = searchBankQuestions(saved, {})
    searchResults[0].text = '不应改库'
    expect(saved.entries[0].text).toBe(entry().text)
  })
  it('保存生成批次后命中缓存，新项目/JD/设置的上下文键不得命中', () => {
    const saved = saveBankBatch(bank(), batch(), NOW + 1)
    expect(cachedBankQuestions(saved, batch())?.map((item) => item.id)).toEqual(['question-one'])
    for (const patch of [{ contextKey: 'context-snapshot-two' }, { projectId: 'different' }, { snapshotId: 'different' }, { model: 'different' }, { providerId: 'different' }, { promptVersion: 'different' }, { kind: 'local-explicit' as const }]) {
      expect(cachedBankQuestions(saved, batch(patch))).toBeUndefined()
    }
    const cached = cachedBankQuestions(saved, batch())!
    cached[0].text = '不应修改库'
    expect(saved.entries[0].text).toBe(entry().text)
  })
  it('重生成追加新批次而不覆盖原批次，缓存选择最新完整批次', () => {
    const first = saveBankBatch(bank(), batch(), NOW)
    const second = addBankQuestions(first, [entry('question-two', { text: '如何验证方案取舍？' })], NOW + 1).bank
    const saved = saveBankBatch(second, batch({ id: 'batch-two', entryIds: ['question-two'], createdAt: NOW + 2 }), NOW + 2)
    expect(saved.batches).toHaveLength(2)
    expect(cachedBankQuestions(saved, batch())?.[0].id).toBe('question-two')
    expect(() => saveBankBatch(saved, batch(), NOW + 3)).toThrow('未覆盖旧记录')
  })
  it('删除题目使对应缓存失效，其他题与批次保留', () => {
    let saved = addBankQuestions(bank(), [entry('question-two', { text: '如何验证上线结果？' })], NOW + 1).bank
    saved = saveBankBatch(saved, batch(), NOW + 1)
    saved = saveBankBatch(saved, batch({ id: 'batch-two', contextKey: 'another', entryIds: ['question-two'] }), NOW + 1)
    const removed = removeBankQuestion(saved, 'question-one', NOW + 2)
    expect(cachedBankQuestions(removed, batch())).toBeUndefined()
    expect(cachedBankQuestions(removed, batch({ contextKey: 'another' }))?.[0].id).toBe('question-two')
    expect(saved.entries).toHaveLength(2)
  })
  it('跨项目或快照必须重新适配；适配种子只含题目字段', () => {
    expect(requiresQuestionAdaptation(entry(), { projectId: 'project-one', snapshotId: 'snapshot-one' })).toBe(false)
    expect(requiresQuestionAdaptation(entry(), { projectId: 'project-one', snapshotId: 'snapshot-two' })).toBe(true)
    expect(requiresQuestionAdaptation(entry(), { projectId: 'project-two', snapshotId: 'snapshot-one' })).toBe(true)
    expect(Object.keys(bankAdaptationSeed(entry()))).toEqual(['bankEntryId', 'question', 'questionType', 'direction'])
  })
  it('拒绝凭据、旧答案、评价及未知字段，错误不回显数据', () => {
    for (const patch of [{ actualAnswer: '旧回答' }, { apiKey: 'synthetic-not-a-real-key' }, { score: 88 }]) {
      expect(() => validateQuestionBank({ ...bank(), entries: [{ ...entry(), ...patch }] })).toThrow('结构无效')
    }
    const synthetic = `sk-${'onlysynthetic'.repeat(3)}`
    expect(() => addBankQuestions(bank(), [entry('unsafe', { text: `不要存入凭据 ${synthetic}` })], NOW + 1)).toThrow('待收录题目无效')
  })
  it('拒绝损坏/未来版本、缺失引用、重复编号和无来源历史', () => {
    expect(() => validateQuestionBank({ ...bank(), schemaVersion: 2 })).toThrow()
    expect(() => saveBankBatch(bank(), batch({ entryIds: ['missing'] }), NOW + 1)).toThrow()
    expect(() => validateQuestionBank({ ...bank(), entries: [entry(), entry()] })).toThrow('编号重复')
    expect(() => addBankQuestions(bank(), [entry('history', { origins: [{ kind: 'history', company: '', role: '' }] })], NOW + 1)).toThrow()
  })
  it('缓存不能跳过跨项目适配或把本地题伪装成模型题', () => {
    expect(() => saveBankBatch(bank(), batch({ projectId: 'project-two', snapshotId: 'snapshot-two' }), NOW + 1)).toThrow('来源不一致')
    expect(() => saveBankBatch(bank(), batch({ kind: 'local-explicit' }), NOW + 1)).toThrow('来源不一致')
    expect(() => saveBankBatch(bank(), batch({ providerId: 'different' }), NOW + 1)).toThrow('来源不一致')
  })
  it('拒绝非法时间、不完整作用域和未知题型，保留未修改数据', () => {
    const original = bank()
    expect(() => setBankFavorite(original, 'missing', true, NOW + 1)).toThrow()
    expect(() => removeBankQuestion(original, 'question-one', NOW - 1)).toThrow()
    expect(() => addBankQuestions(original, [entry('bad', { scope: 'company-role', company: '' })], NOW + 1)).toThrow()
    expect(() => validateQuestionBank({ ...original, entries: [{ ...entry(), questionType: 'unknown' }] })).toThrow()
    expect(() => validateQuestionBank({ ...original, updatedAt: NOW - 1 })).toThrow()
    expect(original.entries).toHaveLength(1)
  })
})
