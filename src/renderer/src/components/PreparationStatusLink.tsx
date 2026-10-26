import { useEffect, useRef, useState } from 'react'
import type { PreparationRun } from '../../../shared/preparationWorkbench'
import { navigateRoute } from '../services/navigation'
import { useAppStore } from '../store/appStore'
import { purposeModel } from '../../../shared/modelCatalog'
export function PreparationStatusLink({ resumeId, jdId, materialIds, round, onChange }: { resumeId: string; jdId: string; materialIds: string[]; round?: string; onChange(run?: PreparationRun): void }): JSX.Element {
  const [status, setStatus] = useState('尚未准备。可先进入准备工作台，收集公司信息并预判本轮问题。')
  const callback = useRef(onChange); callback.current = onChange
  const ids = [...materialIds].sort().join('|')
  useEffect(() => {
    let mounted = true, previous = ''
    const load = async (): Promise<void> => {
      try {
        const workspace = await window.interviewApi.preparation.load()
        if (!mounted) return
        const run = workspace.runs.find((row) => row.draft.primaryResumeId === resumeId && row.draft.jobDescriptionId === jdId && [...row.draft.materialIds].sort().join('|') === ids && (!round || row.draft.round === round))
        if (run) {
          const state = useAppStore.getState(), model = purposeModel(state, 'preparation')
          const currentDraft = workspace.drafts.find((row) => row.id === run.draft.id)
          const changed = run.coverage.some((row) => !row.documentId.startsWith('web-') && state.documents.find((doc) => doc.id === row.documentId)?.content.length !== row.totalCharacters) || run.anchors.some((anchor) => !anchor.documentId.startsWith('web-') && state.documents.find((doc) => doc.id === anchor.documentId)?.content.slice(anchor.start, anchor.end) !== anchor.quote)
          run.stale = run.stale || changed || JSON.stringify(currentDraft) !== JSON.stringify(run.draft) || JSON.stringify(workspace.options) !== JSON.stringify(run.options) || model.providerId !== run.model.providerId || model.modelId !== run.model.modelId
        }
        const signature = `${run?.id}:${run?.updatedAt}:${run?.phase}:${run?.stale}`
        if (signature === previous) return
        previous = signature
        callback.current(run && !run.stale && ['complete', 'partial'].includes(run.phase) ? run : undefined)
        setStatus(run ? run.stale ? '资料或搜索已更新。请回工作台重新准备；当前回答继续使用原始资料。' : run.phase === 'complete' ? `本场准备已就绪：${run.draft.round}。后续回答将参考岗位分析与预测依据。` : run.message : '本场尚未准备。可直接开始面试，也可先到工作台预判问题。')
      } catch (error) { if (mounted) setStatus(`准备状态读取失败：${String(error)}。可进入工作台检查。`) }
    }
    void load(); const timer = setInterval(() => void load(), 2000)
    return () => { mounted = false; clearInterval(timer) }
  }, [resumeId, jdId, ids, round])
  return <section className="speech-support-card preparation-status-link" aria-label="本场准备状态"><strong>面试准备</strong><p role="status">{status}</p><button className="secondary-button" onClick={() => navigateRoute({ destination: 'projects', section: 'materials' })}>进入准备工作台</button><small>这里仅显示状态，不会自动重新调用模型。</small></section>
}
