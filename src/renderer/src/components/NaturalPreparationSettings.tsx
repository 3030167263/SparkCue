import type { NaturalAnswerConfiguration, ProviderProfile } from '../../../shared/types'

export function NaturalPreparationSettings({ configuration, providers, disabled, onChange, saveMode = 'draft' }: {
  configuration: NaturalAnswerConfiguration
  providers: ProviderProfile[]
  disabled: boolean
  saveMode?: 'draft' | 'quick'
  onChange(change: Partial<NaturalAnswerConfiguration>): void
}): JSX.Element {
  const model = configuration.preparationModel
  return <>
    <label className="field"><span>独立事实补充权限</span><select aria-label="自然口语补充权限" disabled={disabled} value={configuration.supplementPolicy} onChange={(event) => onChange({ supplementPolicy: event.target.value as NaturalAnswerConfiguration['supplementPolicy'] })}><option value="anchored-actions-qualitative">围绕已有事实补充行动与定性结果（待核实）</option><option value="facts-only">仅已确认事实</option></select><small>不随十档变化。{saveMode === 'quick' ? '点击保存并应用后用于新的回答。' : '草稿必须发布才用于正式面试。'}</small></label>
    <label className="field"><span>后台准备服务商</span><select aria-label="自然口语准备服务商" disabled={disabled} value={model.providerId} onChange={(event) => {
      const provider = providers.find((item) => item.id === event.target.value)
      if (provider) onChange({ preparationModel: { ...model, providerId: provider.id, model: provider.id === 'deepseek' ? 'deepseek-v4-pro' : provider.model } })
    }}>{providers.filter((provider) => provider.enabled || provider.id === model.providerId).map((provider) => <option key={provider.id} value={provider.id}>{provider.name}{provider.enabled ? '' : '（未启用）'}</option>)}</select><small>独立于实时回答服务商。复用“模型连接”中的密钥；不把密钥写入方案。</small></label>
    <label className="field"><span>后台准备模型</span><input aria-label="自然口语准备模型" disabled={disabled} value={model.model} onChange={(event) => onChange({ preparationModel: { ...model, model: event.target.value } })} /><small>例如 deepseek-v4-pro。仅在绑定资料后后台运行，不阻塞实时回答；完成后下一次生成才采用。</small></label>
    <label className="field"><span>后台准备输出上限</span><input aria-label="自然口语准备输出上限" disabled={disabled} type="number" min="64" max="8192" value={model.maxOutputTokens} onChange={(event) => onChange({ preparationModel: { ...model, maxOutputTokens: Number(event.target.value) } })} /><small>独立于口述稿时长。推理模型需要为思考与整理结果预留空间，上限不代表一定用满；会产生模型调用费用。</small></label>
  </>
}
