import { useState } from 'react'
import { effectivePromptSnapshot } from '../../../shared/promptConfiguration'
import type { NaturalAnswerConfiguration } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { saveInferencePolicy } from '../services/promptControls'

/** Save a new immutable revision; never cancel or regenerate the current answer. */
export function AnswerInferenceControl(): JSX.Element | null {
  const workspace = useAppStore((state) => state.promptWorkspace)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('独立于十档；只影响下一次回答')
  const snapshot = workspace ? effectivePromptSnapshot(workspace) : undefined
  if (!snapshot?.naturalAnswer) return null
  const change = async (policy: NaturalAnswerConfiguration['supplementPolicy']) => {
    if (saving) return
    setSaving(true); setFeedback('正在保存；当前答案保持不变')
    try {
      await saveInferencePolicy(policy)
      setFeedback('已保存，下一次回答使用；当前答案不变')
    } catch (error) { setFeedback(`保存失败，原设置保留：${String(error)}`) }
    finally { setSaving(false) }
  }
  return <label className="inference-control"><span>事实与推演</span><select aria-label="本轮方法推演" aria-describedby="inference-feedback" disabled={saving}
    value={snapshot.naturalAnswer.supplementPolicy} onChange={(event) => void change(event.target.value as NaturalAnswerConfiguration['supplementPolicy'])}>
    <option value="facts-first-inference">事实优先 + 方法推演</option><option value="facts-only">仅已确认事实</option>
    {snapshot.naturalAnswer.supplementPolicy === 'anchored-actions-qualitative' && <option value="anchored-actions-qualitative">旧版候选稿权限</option>}
  </select><small id="inference-feedback" role="status">{feedback}</small></label>
}
