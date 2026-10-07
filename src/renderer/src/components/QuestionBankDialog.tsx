import { Search, Star, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { searchBankQuestions, type QuestionBankWorkspace } from '../../../shared/questionBank'
import { historyQuestionKey, type HistoryBankQuestion } from '../../../shared/questionBankHistory'
import type { QuestionGenerationInput } from '../../../shared/questionGeneration'
import type { SimulationQuestionType } from '../../../shared/types'
import { useAppStore } from '../store/appStore'

const typeNames: Record<SimulationQuestionType, string> = { motivation: '动机与匹配', behavioral: '经历行为', 'business-case': '业务情境', 'professional-depth': '专业深度', leadership: '协作与领导', reflection: '反思复盘' }
const originNames = { model: '模型出题', 'local-explicit': '本地题目', history: '历史自选收录', manual: '手动收录' }
type Choices = NonNullable<QuestionGenerationInput['bankSelections']>
interface Picker { slots: Array<{ id: string; direction: string }>; choices: Choices; onApply(choices: Choices): void }

export function QuestionBankDialog({ onClose, picker, returnFocus }: { onClose(): void; picker?: Picker; returnFocus?: HTMLElement }): JSX.Element {
  const [bank, setBank] = useState<QuestionBankWorkspace>()
  const [history, setHistory] = useState<HistoryBankQuestion[]>([])
  const [tab, setTab] = useState<'bank' | 'history'>('bank')
  const [query, setQuery] = useState(''), [favoriteOnly, setFavoriteOnly] = useState(false)
  const [questionType, setQuestionType] = useState<SimulationQuestionType | ''>('')
  const [company, setCompany] = useState(''), [role, setRole] = useState('')
  const [limit, setLimit] = useState(100), [removeId, setRemoveId] = useState<string>()
  const [selectedHistory, setSelectedHistory] = useState<string[]>([])
  const [choices, setChoices] = useState<Choices>(picker?.choices ?? [])
  const [slotId, setSlotId] = useState(picker?.slots[0]?.id ?? '')
  const [busy, setBusy] = useState(true), [message, setMessage] = useState('正在读取本机题库…'), [error, setError] = useState('')
  const mounted = useRef(true), locked = useRef(false), close = useRef<HTMLButtonElement>(null), box = useRef<HTMLElement>(null)
  const operate = async (task: () => Promise<void>): Promise<void> => {
    if (locked.current) return
    locked.current = true; setBusy(true); setError('')
    try { await task() } catch (cause) { if (mounted.current) setError(String(cause instanceof Error ? cause.message : cause).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, '')) }
    finally { locked.current = false; if (mounted.current) setBusy(false) }
  }
  const refresh = async (): Promise<void> => {
    const data = await window.interviewApi.questionBank.load()
    if (!mounted.current) return
    setBank(data); setChoices((current) => current.filter((choice) => data.entries.some((entry) => entry.id === choice.entryId)))
  }
  useEffect(() => {
    const previous = returnFocus ?? document.activeElement as HTMLElement | null
    mounted.current = true; close.current?.focus()
    // A removed row or a native window resize can leave focus on body. Escape
    // must still dismiss the modal and Tab must return to its focus trap.
    const recoverKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') { event.preventDefault(); onClose() }
      else if (event.key === 'Tab' && !box.current?.contains(document.activeElement)) { event.preventDefault(); close.current?.focus() }
    }
    window.addEventListener('keydown', recoverKey)
    void operate(async () => { await refresh(); if (mounted.current) setMessage('题库在全软件共享；这里只保存问题与来源，不保存你的答案或评价。') })
    return () => { mounted.current = false; window.removeEventListener('keydown', recoverKey); if (previous?.isConnected) previous.focus() }
  }, [])
  const matches = useMemo(() => bank ? searchBankQuestions(bank, { text: query, favoriteOnly, questionType: questionType || undefined, company, role }) : [], [bank, query, favoriteOnly, questionType, company, role])
  const historyMatches = useMemo(() => history.filter((item) => [item.text, item.company, item.role, item.direction].join(' ').toLowerCase().includes(query.toLowerCase().trim())), [history, query])
  const companies = [...new Set(bank?.entries.flatMap((entry) => [entry.company, ...entry.origins.map((origin) => origin.company)]).filter(Boolean))].sort()
  const roles = [...new Set(bank?.entries.flatMap((entry) => [entry.role, ...entry.origins.map((origin) => origin.role)]).filter(Boolean))].sort()
  const chooseHistory = (): void => {
    void operate(async () => {
      await useAppStore.getState().persist(true)
      const items = await window.interviewApi.questionBank.history()
      if (mounted.current) { setHistory(items); setSelectedHistory([]); setTab('history'); setLimit(100); setMessage('仅展示已开始且有记录的问题；旧版未绑定项目、聊天与未确认转写不收录。勾选后才会保存到题库。') }
    })
  }
  return createPortal(<div className="document-preview-layer prompt-trace-dialog-layer" role="dialog" aria-modal="true" aria-label="共享本地题库" onKeyDown={(event) => {
    if (event.key === 'Escape') { event.preventDefault(); onClose() }
    if (event.key === 'Tab') {
      const elements = Array.from(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select:not(:disabled),input:not(:disabled),summary,[tabindex="0"]') ?? [])
      const first = elements[0], last = elements.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }}><section ref={box} className="prompt-trace-dialog question-bank-dialog" aria-busy={busy}>
    <header><div><span className="eyebrow">全软件共享 · 仅存本机</span><h2>{picker ? '从题库选择考察问题' : '共享本地题库'}</h2></div><button ref={close} className="icon-button" aria-label="关闭共享题库" onClick={onClose}><X size={18} /></button></header>
    <div className="question-bank-toolbar">
      <div className="prompt-trace-tabs"><button className={tab === 'bank' ? 'active' : ''} disabled={busy} onClick={() => { setTab('bank'); setLimit(100) }}>题库 {bank?.entries.length ?? 0}</button><button className={tab === 'history' ? 'active' : ''} disabled={busy} onClick={chooseHistory}>自选历史问题收录</button><button disabled={busy} onClick={() => void operate(async () => { await refresh(); setMessage('已刷新题库。') })}>刷新</button></div>
      <label className="question-bank-search"><Search size={16} /><input aria-label="搜索题库问题" placeholder="搜索问题、公司、岗位、考察方向" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(100) }} /></label>
      {tab === 'bank' && <div className="question-bank-filters"><label>题型<select value={questionType} onChange={(event) => setQuestionType(event.target.value as typeof questionType)}><option value="">全部题型</option>{Object.entries(typeNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label><label>公司<select value={company} onChange={(event) => setCompany(event.target.value)}><option value="">全部公司</option>{companies.map((value) => <option key={value}>{value}</option>)}</select></label><label>岗位<select value={role} onChange={(event) => setRole(event.target.value)}><option value="">全部岗位</option>{roles.map((value) => <option key={value}>{value}</option>)}</select></label><label className="question-bank-favorite-filter"><input type="checkbox" checked={favoriteOnly} onChange={(event) => setFavoriteOnly(event.target.checked)} />只看收藏</label></div>}
      {picker && tab === 'bank' && <div className="question-bank-selection"><label>将所选问题用于<select aria-label="目标题目槽位" value={slotId} onChange={(event) => setSlotId(event.target.value)}>{picker.slots.map((slot, index) => <option key={slot.id} value={slot.id}>第 {index + 1} 题 · {slot.direction}</option>)}</select></label><p>选题后仍需点击生成：模型会按本场资料适配考察意图，不直接复制旧题中的个人事实。选择本地/演示模式时，仅按目标方向与题型生成通用替代题，不承诺完成语义改写。</p><div>{choices.map((choice) => <span key={choice.slotId}>第 {picker.slots.findIndex((slot) => slot.id === choice.slotId) + 1} 题已选<button aria-label={`清除${choice.slotId}选择`} onClick={() => setChoices((items) => items.filter((item) => item.slotId !== choice.slotId))}><X size={12} /></button></span>)}</div></div>}
      <p className="question-bank-message" role="status">{message}</p>{error && <p className="question-bank-error" role="alert">{error}</p>}
    </div>
    <div className="question-bank-list" tabIndex={0}>
      {tab === 'bank' ? <>{matches.slice(0, limit).map((entry) => <article key={entry.id} data-testid="bank-question">
        <header><span>{typeNames[entry.questionType]} · {entry.direction}</span><button className={`icon-button ${entry.favorite ? 'is-favorite' : ''}`} disabled={busy} aria-label={entry.favorite ? '取消收藏' : '收藏问题'} aria-pressed={entry.favorite} onClick={() => void operate(async () => { await window.interviewApi.questionBank.favorite(entry.id, !entry.favorite); await refresh(); if (mounted.current) setMessage(entry.favorite ? '已取消收藏。' : '已收藏，可在所有项目中查找。') })}><Star size={16} fill={entry.favorite ? 'currentColor' : 'none'} /></button></header>
        <p>{entry.text}</p><small>{entry.company || '未记录公司'} · {entry.role || '通用岗位'} · 适用范围：{entry.scope === 'company-role' ? '公司与岗位' : entry.scope === 'role' ? '岗位' : '通用'}</small>
        <details><summary>查看来源与考察维度（{entry.origins.length}）</summary><p>{entry.dimensionLabels.join('、') || '没有单独记录观察维度'}</p>{entry.origins.map((origin, index) => <p key={index}>{originNames[origin.kind]} · {origin.company} · {origin.role}{origin.sessionId ? ` · 会话 ${origin.sessionId}` : ''}{origin.projectId ? ` · 项目 ${origin.projectId} / ${origin.snapshotId}` : ''}</p>)}</details>
        <footer>{picker && <button className="secondary-button" disabled={busy || !slotId || choices.some((choice) => choice.entryId === entry.id && choice.slotId !== slotId)} onClick={() => setChoices((items) => [...items.filter((item) => item.slotId !== slotId), { slotId, entryId: entry.id }])}>{choices.some((choice) => choice.entryId === entry.id && choice.slotId === slotId) ? '本题已选' : `用于第 ${picker.slots.findIndex((slot) => slot.id === slotId) + 1} 题`}</button>}
          {removeId === entry.id ? <><span>只移除题库条目，不删除历史计划与回答。</span><button className="secondary-button" disabled={busy} onClick={() => void operate(async () => { await window.interviewApi.questionBank.remove(entry.id); await refresh(); if (mounted.current) { setRemoveId(undefined); setMessage('题库条目已移除，历史记录保持不变。相关缓存已失效。') } })}>确认移除</button><button className="text-button" disabled={busy} onClick={() => setRemoveId(undefined)}>取消</button></> : <button className="text-button" disabled={busy} onClick={() => setRemoveId(entry.id)}><Trash2 size={13} />移除</button>}</footer>
      </article>)}{!matches.length && !busy && <p className="question-bank-empty">{bank?.entries.length ? '没有匹配的问题，试试减少筛选条件。' : '题库还没有题目。完成一次生成，或自行收录历史问题后即可在这里查看。'}</p>}</> : <>{historyMatches.slice(0, limit).map((item) => { const key = historyQuestionKey(item); return <article key={key} data-testid="bank-history-question"><label className="question-bank-history-choice"><input type="checkbox" checked={selectedHistory.includes(key)} disabled={busy || (!selectedHistory.includes(key) && selectedHistory.length >= 60)} onChange={(event) => setSelectedHistory((items) => event.target.checked ? [...items, key] : items.filter((value) => value !== key))} /><span>{item.text}</span></label><small>{item.company} · {item.role} · {item.direction} · {new Date(item.sessionTime).toLocaleString()}</small></article> })}{!historyMatches.length && !busy && <p className="question-bank-empty">没有可收录的历史问题；需先完成有项目来源的练习或面试记录。</p>}</>}
      {(tab === 'bank' ? matches.length : historyMatches.length) > limit && <button className="secondary-button" onClick={() => setLimit((value) => value + 100)}>显示更多问题</button>}
    </div>
    <footer className="question-bank-footer"><small>{tab === 'bank' ? `匹配 ${matches.length} 道${picker ? ` · 选中 ${choices.length}/${picker.slots.length} 道` : ''}` : `已选 ${selectedHistory.length}/60 道；不会自动收录整场`}</small>{tab === 'history' ? <button className="primary-button" disabled={busy || !selectedHistory.length} onClick={() => void operate(async () => { const refs = history.filter((item) => selectedHistory.includes(historyQuestionKey(item))).map(({ kind, sessionId, questionId }) => ({ kind, sessionId, questionId })); await window.interviewApi.questionBank.enroll(refs); await refresh(); if (mounted.current) { setSelectedHistory([]); setMessage(`已收录所选 ${refs.length} 道问题，相同题目合并来源；没有复制回答与评价。`); setTab('bank') } })}>收录选中的历史问题</button> : picker ? <button className="primary-button" disabled={busy || !bank} onClick={() => { picker.onApply(choices); onClose() }}>应用选题</button> : <button className="secondary-button" onClick={onClose}>关闭题库</button>}</footer>
  </section></div>, document.body)
}
