import { useState } from 'react'
import { createPortal } from 'react-dom'
import { UsersRound, X } from 'lucide-react'
import { PARTICIPANT_ROLE_LABELS, resolvedParticipant, type GroupInterviewConfig, type ParticipantRole } from '../../../shared/groupInterview'
import type { InterviewSession } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { useModalFocus } from '../services/useModalFocus'
import { DEFAULT_PANEL_RULES, DEFAULT_DISCUSSION_RULES } from '../../../shared/groupAssistance'

export function GroupInterviewSetup({ config, disabled, onChange }: { config: GroupInterviewConfig; disabled: boolean; onChange(config: GroupInterviewConfig): void }): JSX.Element {
  return <section className="panel group-interview-setup" aria-label="多人面试设置">
    <label className="toggle-row"><div><strong><UsersRound size={16} />多人面试</strong><span>开始前开启，默认关闭。区分匿名声音后，由你确认面试官、其他候选人和主持人；不把所有非本人声音当作面试官。</span></div><input aria-label="启用多人面试" type="checkbox" disabled={disabled} checked={config.enabled} onChange={(event) => onChange({ ...config, enabled: event.target.checked })} /></label>
    {config.enabled && <div className="group-setup-fields"><label className="field"><span>本场形式</span><select aria-label="多人面试形式" disabled={disabled} value={config.mode} onChange={(event) => onChange({ ...config, mode: event.target.value as GroupInterviewConfig['mode'] })}><option value="panel">多人面试我</option><option value="discussion">无领导小组讨论</option></select><small>开始后锁定形式；结束后可重新选择。</small></label>
      {config.mode === 'discussion' && <><label className="field"><span>讨论议题（选填）</span><input aria-label="小组讨论议题" disabled={disabled} maxLength={3000} value={config.topic} placeholder="例如：如何提升新产品的用户留存？" onChange={(event) => onChange({ ...config, topic: event.target.value })} /></label><label className="field"><span>讨论时长（分钟）</span><input aria-label="小组讨论时长" disabled={disabled} type="number" min="1" max="180" value={config.durationMinutes} onChange={(event) => onChange({ ...config, durationMinutes: Math.min(180, Math.max(1, Number(event.target.value) || 30)) })} /></label></>}
      <p className="group-setup-note">电脑支持系统音频与本人麦克风；手机使用混合麦克风，需注册本人声纹。本地 FunASR 提供匿名分组；其他识别方式保留文字并由你手动确认。短句和重叠发言仍可能无法归组。</p>
      <details className="group-rules-editor"><summary>查看 / 编辑本场多人建议规则</summary><label className="field"><span>{config.mode === 'panel' ? '多人面试回答规则' : '讨论节点建议规则'}</span><textarea aria-label="本场多人建议规则" disabled={disabled} maxLength={10000} value={config.mode === 'panel' ? config.panelRules ?? DEFAULT_PANEL_RULES : config.discussionRules ?? DEFAULT_DISCUSSION_RULES} onChange={(event) => onChange({ ...config, [config.mode === 'panel' ? 'panelRules' : 'discussionRules']: event.target.value })} /><small>随本场请求发送，可在 AI 请求中查看。只影响本场多人建议，不改写简历、JD 或已发布方案；清空后本场不发送此规则。</small></label><button className="secondary-button" disabled={disabled} onClick={() => onChange({ ...config, [config.mode === 'panel' ? 'panelRules' : 'discussionRules']: undefined })}>恢复本场默认规则</button></details>
    </div>}
  </section>
}

export function GroupParticipantsDialog({ sessionId, onClose }: { sessionId: string; onClose(): void }): JSX.Element {
  const modal = useModalFocus(onClose)
  const store = useAppStore()
  const session = store.sessions.find((item) => item.id === sessionId)
  const [message, setMessage] = useState('')
  if (!session?.groupInterview) return <></>
  const participants = session.groupInterview.participants.filter((item) => !item.mergedIntoId)
  const mutate = (operation: () => void): void => { try { operation(); setMessage('身份更正已更新；历史原文仍保留。') } catch (error) { setMessage(error instanceof Error ? error.message : '身份更新失败。') } }
  return createPortal(<div className="document-preview-layer" role="presentation"><aside ref={modal} className="profile-revision-dialog group-participants-dialog" role="dialog" aria-modal="true" aria-label="参与者与发言归属">
    <header><div><span className="eyebrow">本场声音与角色</span><h2>参与者与发言归属</h2><p>声纹分组不是身份认证。角色与姓名由你确认；相似度不是准确率百分比。</p></div><button className="icon-button" aria-label="关闭参与者" onClick={onClose}><X size={18} /></button></header>
    <div className="group-dialog-content">
      {message && <div className="notice" role="status">{message}</div>}
      <div className="prompt-basic-actions"><button className="secondary-button" onClick={() => mutate(() => store.registerGroupIdentity({ sessionId, utteranceId: `manual-${crypto.randomUUID()}`, participantId: `${sessionId}:manual-${crypto.randomUUID()}`, identityStatus: 'provisional' }, 'mixed'))}>新增发言者</button></div>
      {!participants.length && <section className="speech-support-card"><p>还没有可归组的人声。文字可以先显示；较短片段可新增发言者后手动指定。</p></section>}
      {participants.map((participant) => <ParticipantEditor key={participant.id} session={session} participantId={participant.id} onUpdate={(role, name) => mutate(() => store.assignGroupParticipant(sessionId, participant.id, role, name))} onMerge={(intoId) => mutate(() => store.mergeGroupParticipants(sessionId, participant.id, intoId))} />)}
      <section className="speech-support-card"><h3>逐段核对（最近 20 条）</h3><p>识别片段存在多人交接或重叠时，不应整段自动当成一人。请核对后分配；无法准确归属的内容可以保留待确认。</p>{session.transcripts.filter((segment) => segment.kind === 'final').slice(-20).map((segment) => <article key={segment.id}><p>{segment.text}</p><label className="field"><span>这段由谁说</span><select aria-label={`更正发言归属 ${segment.id}`} value={resolvedParticipant(session.groupInterview!, segment.participantId)?.id ?? ''} onChange={(event) => { mutate(() => store.assignGroupSegment(sessionId, segment.id, event.target.value)) }}><option value="">待确认 / 尚未可靠拆分</option>{participants.map((participant) => <option value={participant.id} key={participant.id}>{participant.name} · {PARTICIPANT_ROLE_LABELS[participant.role]}</option>)}</select></label></article>)}</section>
      {session.groupInterview.identityNotes.length > 0 && <section className="speech-support-card"><h3>识别说明</h3>{session.groupInterview.identityNotes.map((note) => <p key={note}>{note}</p>)}</section>}
    </div>
  </aside></div>, document.body)
}

export function GroupSetupDialog({ config, onChange, onClose, preparationStatus }: { config: GroupInterviewConfig; onChange(config: GroupInterviewConfig): void; onClose(): void; preparationStatus: string }): JSX.Element {
  const modal = useModalFocus(onClose)
  return createPortal(<div className="document-preview-layer" role="presentation"><aside ref={modal} className="profile-revision-dialog group-participants-dialog" role="dialog" aria-modal="true" aria-label="面试形式设置"><header><div><span className="eyebrow">开始面试前设置</span><h2>本场面试形式</h2><p>默认单人；开启多人后选择面试或讨论形式，开始后锁定。</p></div><button className="icon-button" aria-label="关闭面试形式" onClick={onClose}><X size={18} /></button></header><div className="group-dialog-content"><GroupInterviewSetup config={config} disabled={false} onChange={onChange} />{config.enabled && <div className="notice" role="status">{preparationStatus}</div>}<div className="prompt-basic-actions"><button className="primary-button" onClick={onClose}>完成设置</button></div></div></aside></div>, document.body)
}

function ParticipantEditor({ session, participantId, onUpdate, onMerge }: { session: InterviewSession; participantId: string; onUpdate(role: ParticipantRole, name: string): void; onMerge(intoId: string): void }): JSX.Element {
  const participant = resolvedParticipant(session.groupInterview!, participantId)!
  const [name, setName] = useState(participant.name)
  const [role, setRole] = useState(participant.role)
  const [mergeTarget, setMergeTarget] = useState('')
  return <section className="speech-support-card" data-testid={`participant-${participant.id}`}><header><strong>{participant.name}</strong><span>{PARTICIPANT_ROLE_LABELS[participant.role]} · {participant.confirmedBy === 'simulation' ? '演示脚本（非真实声纹）' : participant.confirmedBy === 'user' ? '本人确认' : participant.role === 'self' ? '输入来源/声纹' : '匿名分组'}</span></header><div className="group-setup-fields"><label className="field"><span>姓名 / 称呼（可编辑）</span><input aria-label={`参与者称呼 ${participant.id}`} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /></label><label className="field"><span>角色</span><select aria-label={`参与者角色 ${participant.id}`} value={role} onChange={(event) => setRole(event.target.value as ParticipantRole)}>{Object.entries(PARTICIPANT_ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div><div className="prompt-basic-actions"><button className="primary-button" onClick={() => onUpdate(role, name)}>确认身份</button><select aria-label={`合并发言者 ${participant.id}`} value={mergeTarget} onChange={(event) => setMergeTarget(event.target.value)}><option value="">选择同一个人的另一分组</option>{session.groupInterview!.participants.filter((item) => !item.mergedIntoId && item.id !== participant.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button className="secondary-button" disabled={!mergeTarget} onClick={() => onMerge(mergeTarget)}>合并到此人</button></div></section>
}
