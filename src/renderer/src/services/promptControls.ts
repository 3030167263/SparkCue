import { currentPromptConfiguration, effectivePromptSnapshot } from '../../../shared/promptConfiguration'
import type { NaturalAnswerConfiguration } from '../../../shared/types'
import { useAppStore } from '../store/appStore'

export async function saveInferencePolicy(policy: NaturalAnswerConfiguration['supplementPolicy']): Promise<void> {
  const workspace = useAppStore.getState().promptWorkspace
  if (!workspace) throw new Error('回答配置尚未加载，请稍后重试。')
  const snapshot = effectivePromptSnapshot(workspace)
  if (!snapshot.naturalAnswer) throw new Error('当前方案不支持独立推演权限，请在 AI 回答中启用自然口语方案。')
  snapshot.naturalAnswer.supplementPolicy = policy
  const result = await window.interviewApi.prompts.configure({ schemeId: workspace.currentSchemeId, baseRevision: currentPromptConfiguration(workspace)?.id,
    snapshot, notes: '面试中切换事实与方法推演；下一次请求生效。' })
  useAppStore.setState({ promptWorkspace: result.workspace, settings: result.settings, promptWorkspaceError: undefined })
}
