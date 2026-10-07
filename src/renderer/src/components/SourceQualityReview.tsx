import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { analyzeSourceQuality, containsCredentialText, redactCredentialText } from '../../../shared/sourceQuality'
import { unsafeCapabilityCard, unsafeJobCapability } from '../../../shared/preparationQuality'
import type { InterviewProject } from '../../../shared/types'
import { useAppStore } from '../store/appStore'

export function SourceQualityReview({ project }: { project: InterviewProject }): JSX.Element | null {
  const cards = useAppStore((state) => state.capabilityCards)
  const rows = useAppStore((state) => state.jobCapabilities)
  const tasks = useAppStore((state) => state.preparationTasks)
  const rebuild = useAppStore((state) => state.rebuildQualityFilteredPreparation)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [saveFailed, setSaveFailed] = useState(false)
  const snapshot = project.snapshots.find((item) => item.id === project.currentSnapshotId)
  if (!snapshot) return null
  const documents = [snapshot.primaryResume, snapshot.jobDescription, ...snapshot.supplementaryResumes, ...snapshot.workMaterials]
  const issues = documents.flatMap((document) => analyzeSourceQuality(document.content).map((issue) => ({ ...issue, documentName: redactCredentialText(document.name) })))
  const affected = [
    ...cards.filter((card) => card.projectId === project.id && card.status !== 'rejected' && unsafeCapabilityCard(card)).map((card) => `能力卡片：${redactCredentialText(card.name)}`),
    ...rows.filter((row) => row.projectId === project.id && unsafeJobCapability(row)).map((row) => `岗位要求：${redactCredentialText(row.name)}`),
    ...tasks.filter((task) => task.projectId === project.id && !['completed', 'dismissed'].includes(task.status) && containsCredentialText(JSON.stringify(task))).map((task) => `准备任务：${redactCredentialText(task.title)}`)
  ]
  if (!issues.length && !affected.length && !saveFailed && !message) return null
  return <details className="source-quality-review" data-testid="source-quality-review">
    <summary><ShieldAlert size={16} />资料质量检查 · {issues.length} 处排除内容 · {affected.length} 项待处理</summary>
    <p>原始资料保留。疑似凭据和页面残留不参与派生分析；发送与导出时不会包含凭据原值。若为有效密钥，请先撤销并更换。</p>
    <ul>{issues.map((issue, index) => <li key={index}><strong>{issue.documentName} · 字符 {issue.start + 1}–{issue.end}</strong><span>{issue.reason}</span><code>{issue.preview}</code></li>)}</ul>
    {message && <p role="status">{message}</p>}
    {saveFailed && <button className="secondary-button" disabled={busy} onClick={async () => {
      setBusy(true)
      try { await useAppStore.getState().persist(true); setSaveFailed(false); setMessage('重建结果已重新保存，原文和历史记录保留。') }
      catch { setMessage('保存仍未完成，请检查数据与隐私中的保存提示。') }
      finally { setBusy(false) }
    }}>重试保存重建结果</button>}
    {affected.length > 0 && <><h4>现有受影响项（历史计划和已完成记录不清空）</h4><ul>{affected.map((label, index) => <li key={index}>{label}</li>)}</ul><button disabled={busy} className="secondary-button" onClick={async () => {
      if (!window.confirm('重新本地分析将替换本项目当前岗位要求，拒绝含凭据的卡片，停用含凭据的待办及失效自动待办。原始资料、已完成任务和历史面试/计划保留。确认处理？')) return
      setBusy(true)
      try { await rebuild(project.id); setMessage('安全分析已重建并保存在本机。原文和历史记录保留。') }
      catch { setSaveFailed(true); setMessage('重建结果尚未确认保存，请检查数据保存提示并重试；不要关闭应用。') }
      finally { setBusy(false) }
    }}>{busy ? '正在重建并保存…' : '确认后重建本项目安全分析'}</button></>}
  </details>
}
