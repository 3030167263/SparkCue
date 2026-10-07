import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { QuestionBankRepository } from '../src/main/services/questionBankRepository'
import { cachedBankQuestions, validateQuestionBank, type QuestionBankEntry } from '../src/shared/questionBank'

const NOW = 1_900_000_000_000
const roots: string[] = []
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'sparkcue-bank-unit-'))
  roots.push(root)
  const file = path.join(root, 'question-bank.json')
  return { root, file, repo: new QuestionBankRepository(file, { now: () => NOW + 10 }) }
}
function entry(id = 'question-one', text = '请说明如何验证技术方案？'): QuestionBankEntry {
  return { id, text, questionType: 'professional-depth', direction: '方案验证', dimensionLabels: ['思考与决策'], scope: 'role', company: '星云', role: '工程师', origins: [{ kind: 'model', company: '星云', role: '工程师', projectId: 'project-one', snapshotId: 'snapshot-one', providerId: 'mock', model: 'mock' }], favorite: false, createdAt: NOW, updatedAt: NOW }
}
const batch = { id: 'batch-one', contextKey: 'context-one', projectId: 'project-one', snapshotId: 'snapshot-one', kind: 'model' as const, providerId: 'mock', model: 'mock', promptVersion: 'questions-v1', createdAt: NOW }

afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (path.dirname(root) !== path.resolve(tmpdir()) || !path.basename(root).startsWith('sparkcue-bank-unit-')) throw new Error('拒绝清理范围外路径')
    await rm(root, { recursive: true, force: true })
  }
})

describe('独立本地题库存储', () => {
  it('第一次读取为空但不创建文件，不改动已有面试或 Prompt 文件', async () => {
    const { root, repo } = await fixture()
    await writeFile(path.join(root, 'interview-state.json'), 'original-interview', 'utf8')
    await writeFile(path.join(root, 'prompt-workspace.json'), 'original-prompt', 'utf8')
    expect((await repo.load()).entries).toEqual([])
    expect((await readdir(root)).sort()).toEqual(['interview-state.json', 'prompt-workspace.json'])
    await repo.add([entry()])
    expect(await readFile(path.join(root, 'interview-state.json'), 'utf8')).toBe('original-interview')
    expect(await readFile(path.join(root, 'prompt-workspace.json'), 'utf8')).toBe('original-prompt')
  })
  it('题目与缓存一同提交，重建存储实例后仍可检索和收藏', async () => {
    const { file, repo } = await fixture()
    expect(await repo.recordGeneration([entry()], batch)).toEqual(['question-one'])
    await repo.favorite('question-one', true)
    const restarted = new QuestionBankRepository(file, { now: () => NOW + 20 })
    const saved = await restarted.load()
    expect(cachedBankQuestions(saved, batch)?.[0].favorite).toBe(true)
    expect(() => validateQuestionBank(saved)).not.toThrow()
  })
  it('提交前取消或资料改变不会写入孤立题目，实际返回项保留去重后的收藏', async () => {
    const { repo } = await fixture()
    await repo.add([entry()]); await repo.favorite('question-one', true)
    const before = await repo.load()
    await expect(repo.recordGenerationEntries([entry('candidate')], batch, async () => { throw new Error('synthetic-cancel-before-commit') })).rejects.toThrow('synthetic-cancel-before-commit')
    expect(await repo.load()).toEqual(before)
    const saved = await repo.recordGenerationEntries([entry('candidate')], batch)
    expect(saved[0].id).toBe('question-one'); expect(saved[0].favorite).toBe(true)
  })
  it('同时添加和收藏在同一队列串行，不丢更新', async () => {
    const { repo } = await fixture()
    await Promise.all([repo.add([entry()]), repo.add([entry('question-two', '如何组织跨团队协作？')]), repo.favorite('question-one', true)])
    const saved = await repo.load()
    expect(saved.entries).toHaveLength(2)
    expect(saved.entries.find((item) => item.id === 'question-one')?.favorite).toBe(true)
  })
  it('去重后的编号进入批次，不保存重复题或失效编号', async () => {
    const { repo } = await fixture()
    await repo.add([entry()])
    expect(await repo.recordGeneration([entry('duplicate')], batch)).toEqual(['question-one'])
    const saved = await repo.load()
    expect(saved.entries).toHaveLength(1)
    expect(saved.batches[0].entryIds).toEqual(['question-one'])
  })
  it('移除题目原子地删除相关缓存，其他批次和备份保留', async () => {
    const { root, repo } = await fixture()
    await repo.recordGeneration([entry()], batch)
    await repo.recordGeneration([entry('question-two', '如何组织协作？')], { ...batch, id: 'batch-two', contextKey: 'context-two' })
    await repo.remove('question-one')
    const saved = await repo.load()
    expect(saved.batches.map((item) => item.id)).toEqual(['batch-two'])
    expect(saved.entries.map((item) => item.id)).toEqual(['question-two'])
    expect((await readdir(path.join(root, 'data-backups', 'question-bank'))).some((name) => name.startsWith('question-bank.'))).toBe(true)
  })
  it('损坏与未来版本明确失败，原文件不被空题库覆盖', async () => {
    const { file, repo } = await fixture()
    for (const content of ['{broken', '{"schemaVersion":999,"entries":[],"batches":[],"updatedAt":1900000000000}']) {
      await writeFile(file, content, 'utf8')
      await expect(repo.load()).rejects.toThrow('本地数据无法安全加载')
      await expect(repo.add([entry()])).rejects.toThrow()
      expect(await readFile(file, 'utf8')).toBe(content)
    }
  })
  it('显式恢复可替换损坏库，删除恢复副本仅影响本题库，其他文件保留', async () => {
    const { file, root, repo } = await fixture()
    await repo.add([entry()]); const bank = await repo.load()
    await writeFile(file, '{broken', 'utf8')
    await expect(repo.load()).rejects.toThrow()
    await repo.replaceForRecovery(bank)
    expect((await repo.load()).entries).toEqual(bank.entries)
    await writeFile(path.join(root, 'interview-state.json'), 'untouched', 'utf8')
    await writeFile(path.join(root, 'question-bank.json.user-copy.json'), 'untouched', 'utf8')
    await repo.replaceForRecovery({ schemaVersion: 1, entries: [], batches: [], updatedAt: NOW + 10 })
    await repo.clearRecoveryCopies()
    expect((await repo.load()).entries).toEqual([])
    expect((await readdir(root)).some((name) => name.startsWith('question-bank.json.corrupt-'))).toBe(false)
    await expect(readdir(path.join(root, 'data-backups', 'question-bank'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(path.join(root, 'interview-state.json'), 'utf8')).toBe('untouched')
    expect(await readFile(path.join(root, 'question-bank.json.user-copy.json'), 'utf8')).toBe('untouched')
  })
  it('原子替换前写入失败保留旧库，之后可重试同一队列', async () => {
    const { file } = await fixture()
    let fail = false
    const repo = new QuestionBankRepository(file, { now: () => NOW + 10, onWriteStage(stage) { if (fail && stage === 'before-rename') throw new Error('synthetic-write-failure') } })
    await repo.add([entry()])
    const before = await readFile(file, 'utf8')
    fail = true
    await expect(repo.favorite('question-one', true)).rejects.toThrow('本地数据保存失败')
    expect(await readFile(file, 'utf8')).toBe(before)
    fail = false
    await repo.favorite('question-one', true)
    expect((await repo.load()).entries[0].favorite).toBe(true)
  })
  it('非法生成批次不会只保存题目，错误后后续操作仍能执行', async () => {
    const { file, repo } = await fixture()
    await expect(repo.recordGeneration([entry()], { ...batch, id: 'question-one' })).rejects.toThrow('生成记录无效')
    await expect(readFile(file, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    await repo.add([entry()])
    expect((await repo.load()).entries).toHaveLength(1)
  })
})
