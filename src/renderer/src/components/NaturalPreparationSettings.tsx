import { useEffect, useRef } from 'react'
import type { NaturalAnswerConfiguration, ProviderProfile } from '../../../shared/types'
import { PurposeModelPicker } from './ModelPicker'
import { outputTokenLimit } from '../../../shared/outputTokens'
import { useAppStore } from '../store/appStore'
import { useRetainedState } from '../services/useRetainedState'

export function NaturalPreparationSettings({ configuration, providers, onChange }: {
  configuration: NaturalAnswerConfiguration; providers: ProviderProfile[]; disabled: boolean; saveMode?: 'draft' | 'quick'; onChange(change: Partial<NaturalAnswerConfiguration>): void
}): JSX.Element {
  const model = configuration.preparationModel
  const selected = useAppStore(state => state.settings.modelBindings?.preparation)
  const limit = outputTokenLimit(selected ? { providerId: selected.providerId, model: selected.modelId } : model)
  const [tokens, setTokens] = useRetainedState(`preparation:tokens:${model.providerId}:${model.model}`, String(model.maxOutputTokens))
  const invalid = useRef(!tokens.trim() || !Number.isInteger(Number(tokens)) || Number(tokens) < 64 || Number(tokens) > limit)
  useEffect(() => { if (!invalid.current) setTokens(String(model.maxOutputTokens)) }, [model.maxOutputTokens])
  return <>
    <label className="field"><span>事实与方法推演</span><select aria-label="自然口语补充权限" value={configuration.supplementPolicy} onChange={(event) => onChange({ supplementPolicy: event.target.value as NaturalAnswerConfiguration['supplementPolicy'] })}><option value="facts-first-inference">事实优先，允许方法推演</option><option value="facts-only">仅已确认事实</option>{configuration.supplementPolicy === 'anchored-actions-qualitative' && <option value="anchored-actions-qualitative">旧版：行动与结果候选稿（建议切换）</option>}</select><small>独立于十档。开启后，未知部分用“我会如何做”自然接续；不编造已发生的行动和成果。保存后只影响下一次回答。</small></label>
    <label className="field"><span>表达方式</span><select aria-label="自然口语表达方式" value={configuration.styleMode} onChange={(event) => onChange({ styleMode: event.target.value as NaturalAnswerConfiguration['styleMode'] })}><option value="natural">自然口语</option><option value="personal">本人表达偏好</option></select><small>本人偏好仅在已有可用学习版本时采用，不复制音色。</small></label>
    <PurposeModelPicker purpose="preparation" />
    <label className="field"><span>准备输出空间上限</span><input aria-label="自然口语准备输出上限" inputMode="numeric" aria-invalid={invalid.current} value={tokens} onChange={(event) => {
      const next = event.target.value; setTokens(next); const value = Number(next)
      invalid.current = !next.trim() || !Number.isInteger(value) || value < 64 || value > limit
      if (!invalid.current) onChange({ preparationModel: { ...model, maxOutputTokens: value } })
    }} /><small>{invalid.current ? `此值未保存；请输入 64～${limit} 的整数，最后有效配置保持不变。` : `范围 64～${limit}。DeepSeek 准备建议从 65536 开始。超过 8192 时最长等待 10 分钟，可取消。上限不代表一定用满。更高用量会增加费用和等待时间。供应商仍受模型与上下文限制，不支持无限制。`}</small></label>
  </>
}
