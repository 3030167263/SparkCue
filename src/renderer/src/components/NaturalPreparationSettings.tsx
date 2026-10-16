import { useEffect, useRef, useState } from 'react'
import type { NaturalAnswerConfiguration, ProviderProfile } from '../../../shared/types'
import { ModelPicker } from './ModelPicker'

export function NaturalPreparationSettings({ configuration, providers, onChange }: {
  configuration: NaturalAnswerConfiguration; providers: ProviderProfile[]; disabled: boolean; saveMode?: 'draft' | 'quick'; onChange(change: Partial<NaturalAnswerConfiguration>): void
}): JSX.Element {
  const model = configuration.preparationModel
  const [tokens, setTokens] = useState(String(model.maxOutputTokens))
  const invalid = useRef(false)
  useEffect(() => { if (!invalid.current) setTokens(String(model.maxOutputTokens)) }, [model.maxOutputTokens])
  return <>
    <label className="field"><span>独立事实补充权限</span><select aria-label="自然口语补充权限" value={configuration.supplementPolicy} onChange={(event) => onChange({ supplementPolicy: event.target.value as NaturalAnswerConfiguration['supplementPolicy'] })}><option value="anchored-actions-qualitative">围绕已有事实补充行动与定性结果（待核实）</option><option value="facts-only">仅已确认事实</option></select><small>独立于十档；新增推演不自动成为个人事实。</small></label>
    <label className="field"><span>表达方式</span><select aria-label="自然口语表达方式" value={configuration.styleMode} onChange={(event) => onChange({ styleMode: event.target.value as NaturalAnswerConfiguration['styleMode'] })}><option value="natural">自然口语</option><option value="personal">本人表达偏好</option></select><small>本人偏好仅在已有可用学习版本时采用，不复制音色。</small></label>
    <ModelPicker label="面试准备模型" providers={providers} value={{ providerId: model.providerId, modelId: model.model }} onChange={(value) => onChange({ preparationModel: { ...model, providerId: value.providerId, model: value.modelId } })} />
    <label className="field"><span>准备输出空间上限</span><input aria-label="自然口语准备输出上限" inputMode="numeric" aria-invalid={invalid.current} value={tokens} onChange={(event) => {
      const next = event.target.value; setTokens(next); const value = Number(next)
      invalid.current = !next.trim() || !Number.isInteger(value) || value < 64 || value > 8192
      if (!invalid.current) onChange({ preparationModel: { ...model, maxOutputTokens: value } })
    }} /><small>{invalid.current ? '此值未保存；请输入 64～8192 的整数，最后有效配置保持不变。' : '独立于口述稿时长；上限不代表一定用满。准备完成后只用于下一次回答，不阻塞面试。'}</small></label>
  </>
}
