import { useEffect, useState } from 'react'
import { UserProfilePanel } from './DocumentsView'
import { SpeechStyleSettings } from './SpeechStyleSettings'
import { useAppStore } from '../store/appStore'

export function PersonalCenterView({ initialSection = 'profile', sessionId }: { initialSection?: string; sessionId?: string }): JSX.Element {
  const store = useAppStore()
  const [section, setSection] = useState(initialSection === 'speech' ? 'speech' : 'profile')
  useEffect(() => { setSection(initialSection === 'speech' ? 'speech' : 'profile') }, [initialSection, sessionId])
  return <div className="page personal-center-page">
    <header className="page-header"><div><span className="eyebrow">我的资料与表达</span><h1>个人中心</h1><p>经历画像记录你做过什么；表达偏好学习你怎么说。两者分开保存，不把 AI 稿件变成个人事实。</p>
      <div className="page-section-tabs" role="tablist" aria-label="个人中心入口">
        <button role="tab" aria-selected={section === 'profile'} className={section === 'profile' ? 'active' : ''} onClick={() => setSection('profile')}>经历画像</button>
        <button role="tab" aria-selected={section === 'speech'} className={section === 'speech' ? 'active' : ''} onClick={() => setSection('speech')}>表达偏好与学习</button>
      </div>
    </div></header>
    <div className="personal-center-content">
      {section === 'profile' ? <UserProfilePanel profile={store.userProfile} sessions={store.sessions}
        onUpdateSettings={store.updateUserProfileSettings} onSaveManualNotes={store.setUserProfileManualNotes}
        onRefresh={() => store.refreshUserProfile('manual')} onRestore={store.restoreUserProfileRevision} onClear={store.clearUserProfile}
        onOpenSource={(documentId) => window.dispatchEvent(new CustomEvent('open-document-preview', { detail: { documentId } }))} />
        : <section className="panel personal-expression-panel"><SpeechStyleSettings initialSessionId={sessionId} /></section>}
    </div>
  </div>
}
