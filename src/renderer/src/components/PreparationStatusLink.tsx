import { useEffect, useRef, useState } from 'react'
import type { PreparationInterviewStatus } from '../../../shared/preparationWorkbench'
import { navigateRoute } from '../services/navigation'
export function PreparationStatusLink({ resumeId, jdId, materialIds, round, compact = false, onChange }: { resumeId: string; jdId: string; materialIds: string[]; round?: string; compact?: boolean; onChange(run?: PreparationInterviewStatus): void }): JSX.Element {
  const [status, setStatus] = useState('尚未准备。可先进入准备工作台，收集公司信息并预判本轮问题。'), [label, setLabel] = useState('尚未准备')
  const callback = useRef(onChange); callback.current = onChange
  const ids = [...materialIds].sort().join('|')
  useEffect(() => {
    let mounted = true, previous = '', loading = false
    const load = async (): Promise<void> => {
      if (loading) return
      loading = true
      try {
        const run = await window.interviewApi.preparation.forInterview({ primaryResumeId: resumeId, jobDescriptionId: jdId, materialIds, round })
        if (!mounted) return
        const signature = `${run?.id}:${run?.updatedAt}:${run?.phase}:${run?.stale}:${run?.usingPrevious}`
        if (signature === previous) return
        previous = signature
        callback.current(run && !run.stale && ['complete', 'partial'].includes(run.phase) ? run : undefined)
        setLabel(run ? run.stale ? '需要更新' : run.usingPrevious ? '沿用上次' : run.phase === 'complete' ? '已就绪' : ['generating', 'searching', 'repairing', 'preparing'].includes(run.phase) ? '正在准备' : '待处理' : '尚未准备')
        setStatus(run ? run.stale ? '资料或搜索已更新。请回工作台重新准备；当前回答继续使用原始资料。' : run.usingPrevious ? run.message : run.phase === 'complete' ? `本场准备已就绪：${run.draft.round}。后续回答将参考岗位分析与预测依据。` : run.message : '本场尚未准备。可直接开始面试，也可先到工作台预判问题。')
      } catch (error) { if (mounted) { callback.current(undefined); setLabel('读取失败'); setStatus(`准备状态读取失败：${String(error)}。可进入工作台检查。`) } }
      finally { loading = false }
    }
    void load(); const timer = setInterval(() => void load(), 2000)
    return () => { mounted = false; clearInterval(timer) }
  }, [resumeId, jdId, ids, round])
  const open = (): void => navigateRoute({ destination: 'projects', section: 'materials' })
  if (compact) return <button className="text-button preparation-runtime-link" title={status} onClick={open}>面试准备：<span role="status">{label}</span> · 查看</button>
  return <section className="speech-support-card preparation-status-link" aria-label="本场准备状态"><strong>面试准备</strong><p role="status">{status}</p><button className="secondary-button" onClick={open}>进入准备工作台</button><small>这里只显示状态，不会自动重新调用模型。</small></section>
}
