import { BadgeCheck, CircleAlert, CircleX, Copy, Download, ExternalLink, Eye, FileCode2, FileImage, FilePlus2, FileText, LoaderCircle, RefreshCw, ScanText, Search, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { assessDocument, documentPreviewExcerpt, findDocumentTextMatches } from '../../../shared/documentReview'
import { inferJobDescriptionMetadata, JD_SECTION_LABELS, RESUME_SECTION_LABELS, parseDocumentStructure, structureForDocument } from '../../../shared/documentStructure'
import { reviewSession } from '../../../shared/sessionReview'
import type { DocumentImportFeedback, DocumentOpenResult, DocumentSectionKind, DocumentSourceStatus, DocumentStructuredBlock, InterviewSession, KnowledgeDocument, OcrProgress, OcrStatus, ProfileRevisionSnapshot, UserProfile } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { QuestionBankDialog } from './QuestionBankDialog'

const TYPE_LABELS: Record<KnowledgeDocument['type'], string> = {
  resume: '简历',
  'job-description': '职位描述',
  project: '项目资料',
  portfolio: '作品集',
  other: '其他'
}

const PROFILE_CATEGORY_LABELS: Record<ProfileRevisionSnapshot['documentedFacts'][number]['category'], string> = {
  skills: '技能',
  experience: '经历',
  project: '项目',
  education: '教育',
  other: '其他'
}

function profileRevisionReason(reason: ProfileRevisionSnapshot['reason']): string {
  return reason === 'resume' ? '简历更新' : reason === 'review' ? '复盘更新' : reason === 'manual' ? '手动编辑' : '回退前快照'
}

function profileRevisionSummary(revision: ProfileRevisionSnapshot): string {
  return `资料 ${revision.documentedFacts.length} 条 · 推断 ${revision.inferences.length} 条 · 训练 ${revision.trainingSignals.length} 条${revision.manualNotes.length ? ` · 备注 ${revision.manualNotes.length} 条` : ''}`
}

function profileRevisionKeywords(revision: ProfileRevisionSnapshot): string[] {
  const categories = [...new Set(revision.documentedFacts.map((fact) => PROFILE_CATEGORY_LABELS[fact.category]))]
  return [...categories, ...(revision.trainingSignals.length ? ['训练线索'] : []), ...(revision.manualNotes.length ? ['补充备注'] : [])].slice(0, 4)
}

export interface DocumentPreviewRequest {
  documentId: string
  quote?: string
}

function extractionLabel(document: KnowledgeDocument): string {
  if (!document.extraction) return '已保存文字'
  if (document.extraction.method === 'native') return '原生文字'
  if (document.extraction.method === 'mixed') return '原生文字 + OCR'
  return '本地 OCR'
}

function feedbackIcon(status: DocumentImportFeedback['status']): JSX.Element {
  if (status === 'error') return <CircleX size={16} aria-hidden="true" />
  if (status === 'warning') return <CircleAlert size={16} aria-hidden="true" />
  return <BadgeCheck size={16} aria-hidden="true" />
}

type DocumentFileKind = 'pdf' | 'word' | 'image' | 'markdown' | 'text' | 'file'

function documentFilePreview(document: KnowledgeDocument): { kind: DocumentFileKind; label: string; description: string } {
  const fileName = (document.path || document.name).trim()
  const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase() : ''
  if (extension === 'pdf') return { kind: 'pdf', label: 'PDF', description: 'PDF 文档' }
  if (['doc', 'docx'].includes(extension)) return { kind: 'word', label: extension === 'doc' ? 'DOC' : 'DOCX', description: 'Word 文档' }
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'tif', 'tiff'].includes(extension)) return { kind: 'image', label: '图片', description: '图片文件' }
  if (['md', 'markdown'].includes(extension)) return { kind: 'markdown', label: 'MD', description: 'Markdown 文档' }
  if (['txt', 'rtf'].includes(extension)) return { kind: 'text', label: extension === 'rtf' ? 'RTF' : 'TXT', description: '文本文件' }
  return { kind: 'file', label: '文件', description: '已导入资料' }
}

function DocumentFilePreview({ document }: { document: KnowledgeDocument }): JSX.Element {
  const preview = documentFilePreview(document)
  const Icon = preview.kind === 'image' ? FileImage : preview.kind === 'markdown' ? FileCode2 : FileText
  return (
    <div className={`document-icon document-file-preview ${preview.kind}`} role="img" aria-label={`${preview.description}：${preview.label}`}>
      <Icon size={18} aria-hidden="true" />
      <span>{preview.label}</span>
    </div>
  )
}

export function DocumentsView({ previewRequest, onPreviewRequestHandled }: { previewRequest?: DocumentPreviewRequest; onPreviewRequestHandled?: () => void }): JSX.Element {
  const documents = useAppStore((state) => state.documents)
  const sessions = useAppStore((state) => state.sessions)
  const userProfile = useAppStore((state) => state.userProfile)
  const importFeedback = useAppStore((state) => state.importFeedback)
  const addDocuments = useAppStore((state) => state.addDocuments)
  const updateDocument = useAppStore((state) => state.updateDocument)
  const removeDocument = useAppStore((state) => state.removeDocument)
  const createDocumentRevision = useAppStore((state) => state.createDocumentRevision)
  const updateUserProfileSettings = useAppStore((state) => state.updateUserProfileSettings)
  const setUserProfileManualNotes = useAppStore((state) => state.setUserProfileManualNotes)
  const refreshUserProfile = useAppStore((state) => state.refreshUserProfile)
  const restoreUserProfileRevision = useAppStore((state) => state.restoreUserProfileRevision)
  const clearUserProfile = useAppStore((state) => state.clearUserProfile)
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrStatus, setOcrStatus] = useState<OcrStatus | null>(null)
  const [progress, setProgress] = useState<OcrProgress | null>(null)
  const [previewRequestState, setPreviewRequestState] = useState<DocumentPreviewRequest | null>(null)
  const [deleteCandidate, setDeleteCandidate] = useState<KnowledgeDocument | null>(null)
  const [librarySection, setLibrarySection] = useState<'library' | 'profile' | 'ocr'>('library')
  const [bankOpen, setBankOpen] = useState(false)
  const bankButton = useRef<HTMLButtonElement>(null)
  const previewDocument = documents.find((item) => item.id === previewRequestState?.documentId)
  const recentFeedback = importFeedback.slice(0, 6)
  const resumes = useMemo(() => documents.filter((item) => item.type === 'resume'), [documents])
  const jobDescriptions = useMemo(() => documents.filter((item) => item.type === 'job-description'), [documents])
  const supportingDocuments = useMemo(() => documents.filter((item) => item.type !== 'resume' && item.type !== 'job-description'), [documents])

  useEffect(() => {
    const removeStatus = window.interviewApi.documents.onOcrStatus(setOcrStatus)
    const removeProgress = window.interviewApi.documents.onProgress(setProgress)
    void window.interviewApi.documents.ocrStatus().then(setOcrStatus)
    return () => { removeStatus(); removeProgress() }
  }, [])

  useEffect(() => {
    if (!previewRequest) return
    if (documents.some((item) => item.id === previewRequest.documentId)) setPreviewRequestState(previewRequest)
    onPreviewRequestHandled?.()
  }, [documents, onPreviewRequestHandled, previewRequest])

  const ingest = async (): Promise<void> => {
    setLoading(true)
    setMessage('')
    try {
      const result = await window.interviewApi.documents.pickAndIngest()
      if (result.documents.length || result.importFeedback.length) addDocuments(result.documents, result.importFeedback)
      const parts = result.documents.length ? [`成功导入 ${result.documents.length} 份资料`] : []
      if (result.warnings.length) parts.push(`${result.warnings.length} 份存在 OCR 警告`)
      if (result.errors.length) parts.push(`${result.errors.length} 份读取失败：${result.errors.map((item) => item.message).join('；')}`)
      setMessage(parts.length ? `${parts.join('，')}。` : '')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '资料导入失败')
    } finally {
      setLoading(false)
    }
  }

  const prepareOcr = async (update = false): Promise<void> => {
    setOcrBusy(true)
    setMessage('')
    try {
      setOcrStatus(await window.interviewApi.documents.prepareOcr(update))
      setMessage(update ? '本地 OCR 已更新并验证完成。' : '本地 OCR 已准备完成；组件与模型会在本机复用，无需重复下载。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '本地 OCR 准备失败')
    } finally {
      setOcrBusy(false)
    }
  }

  const changeDocumentType = (document: KnowledgeDocument, type: KnowledgeDocument['type']): void => {
    const structure = parseDocumentStructure(document.content, type)
    updateDocument(document.id, {
      type,
      metadata: {
        ...document.metadata,
        ...(type === 'job-description' ? { jobDescription: inferJobDescriptionMetadata(document.name, document.content, document.metadata?.jobDescription, structure) } : {}),
        structure
      }
    })
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <span className="eyebrow">本地知识库</span>
          <h1>面试资料</h1>
          <p>{librarySection === 'library' ? '查看并管理已经导入的简历、JD 与项目资料。' : librarySection === 'profile' ? '查看跨项目的本地资料摘要；可确认的经历事实请在面试项目中使用能力卡片。' : '准备并管理只在本机运行的扫描 PDF 与图片 OCR。'}</p>
          <div className="page-section-tabs" role="tablist" aria-label="资料库入口">
            <button role="tab" aria-selected={librarySection === 'library'} className={librarySection === 'library' ? 'active' : ''} onClick={() => setLibrarySection('library')}>资料库</button>
            <button role="tab" aria-selected={librarySection === 'profile'} className={librarySection === 'profile' ? 'active' : ''} onClick={() => setLibrarySection('profile')}>能力卡片与画像</button>
            <button role="tab" aria-selected={librarySection === 'ocr'} className={librarySection === 'ocr' ? 'active' : ''} onClick={() => setLibrarySection('ocr')}>导入与 OCR</button>
            <button ref={bankButton} onClick={() => setBankOpen(true)}>共享题库</button>
          </div>
        </div>
        <button className="primary-button" onClick={() => void ingest()} disabled={loading}>
          <FilePlus2 size={17} /> {loading ? '正在解析…' : '导入资料'}
        </button>
      </header>
      {message && <div className="notice">{message}</div>}
      {bankOpen && <QuestionBankDialog returnFocus={bankButton.current ?? undefined} onClose={() => setBankOpen(false)} />}
      {librarySection === 'ocr' && <section className="panel ocr-runtime-card">
        <div className="ocr-runtime-copy"><ScanText size={20} /><div><strong>扫描 PDF 与图片 OCR</strong><span>首次准备会在本机安装并缓存 PP-OCRv5；完成后会跨启动复用，已识别的同一文件也会直接复用本地结果。</span></div></div>
        <div className={`runtime-status ${ocrStatus?.state ?? 'not-ready'}`}><span className="live-dot on" /><div><strong>{ocrStatus?.state === 'ready' ? '已准备' : ocrStatus?.state === 'preparing' ? '准备中' : ocrStatus?.state === 'error' ? '异常' : '未准备'}</strong><small>{ocrStatus?.message ?? '正在检查本地 OCR 状态…'}</small></div></div>
        <div className="runtime-actions">
          <button className="secondary-button" disabled={ocrBusy || ocrStatus?.state === 'ready'} onClick={() => void prepareOcr(false)}>{ocrBusy ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}准备本地 OCR</button>
          <button className="secondary-button" disabled={ocrBusy} onClick={() => void prepareOcr(true)}><RefreshCw className={ocrBusy ? 'spin' : ''} size={14} />检查更新</button>
        </div>
        {progress && loading && <div className="ingest-progress"><div><span>{progress.fileName}</span><strong>{progress.current}/{progress.total}</strong></div><progress max={Math.max(1, progress.total)} value={progress.current} /><small>{progress.message}</small></div>}
      </section>}
      {librarySection === 'profile' && <UserProfilePanel
        profile={userProfile}
        sessions={sessions}
        onUpdateSettings={updateUserProfileSettings}
        onSaveManualNotes={setUserProfileManualNotes}
        onRefresh={() => refreshUserProfile('manual')}
        onRestore={restoreUserProfileRevision}
        onClear={clearUserProfile}
        onOpenSource={(id) => setPreviewRequestState({ documentId: id })}
      />}
      {librarySection === 'library' && (!documents.length ? (
        <section className="panel empty-panel">
          <FileText size={32} />
          <h2>还没有面试资料</h2>
          <p>建议先导入简历和目标岗位 JD，系统会自动判断资料类型。</p>
          <button className="secondary-button" disabled={loading} onClick={() => void ingest()}>{loading ? '正在解析…' : '选择 PDF、图片、DOCX、TXT 或 Markdown'}</button>
        </section>
      ) : (
        <section className="document-library" aria-label="按类型整理的面试资料">
          <div className="document-primary-groups">
            <DocumentCollection
              type="resume"
              title="简历"
              description="用于开始面试前的简历编号绑定，可导入多个版本。"
              documents={resumes}
              onPreview={(document) => setPreviewRequestState({ documentId: document.id })}
              onRemove={setDeleteCandidate}
              onTypeChange={changeDocumentType}
            />
            <DocumentCollection
              type="job-description"
              title="岗位 JD"
              description="用于开始面试前的岗位绑定；导入后会在本机自动分类回填，公司名称需在详情内确认。"
              documents={jobDescriptions}
              onPreview={(document) => setPreviewRequestState({ documentId: document.id })}
              onRemove={setDeleteCandidate}
              onTypeChange={changeDocumentType}
            />
          </div>
          {supportingDocuments.length > 0 && <DocumentCollection
            type="supporting"
            title="项目与其他资料"
            description="补充材料可被检索引用，但不会替代面试开始前必选的简历与岗位 JD。"
            documents={supportingDocuments}
            onPreview={(document) => setPreviewRequestState({ documentId: document.id })}
            onRemove={setDeleteCandidate}
            onTypeChange={changeDocumentType}
          />}
        </section>
      ))}
      {librarySection === 'library' && recentFeedback.length > 0 && (
        <section className="panel import-feedback-panel" aria-label="最近导入结果" data-testid="import-feedback-panel">
          <header>
            <div><span className="eyebrow">导入记录</span><h2>最近导入结果</h2></div>
            <span>保留最近 {Math.min(importFeedback.length, 40)} 条</span>
          </header>
          <div className="import-feedback-list">
            {recentFeedback.map((feedback) => {
              const linkedDocument = feedback.documentId ? documents.find((item) => item.id === feedback.documentId) : undefined
              return (
                <article className={`import-feedback-item ${feedback.status}`} key={feedback.id}>
                  <span className="import-feedback-icon">{feedbackIcon(feedback.status)}</span>
                  <div>
                    <strong>{feedback.fileName}</strong>
                    <p>{feedback.summary}</p>
                    {feedback.details.map((detail) => <small key={detail}>{detail}</small>)}
                  </div>
                  {linkedDocument && <button className="text-button" onClick={() => setPreviewRequestState({ documentId: linkedDocument.id })}>查看内容</button>}
                </article>
              )
            })}
          </div>
        </section>
      )}
      {previewDocument && <DocumentPreview
        document={previewDocument}
        initialSearch={previewRequestState?.quote}
        onUpdate={(patch) => updateDocument(previewDocument.id, patch)}
        onCreateRevision={(patch) => {
          const revision = createDocumentRevision(previewDocument.id, patch)
          if (revision) setPreviewRequestState({ documentId: revision.id })
          return revision
        }}
        onClose={() => setPreviewRequestState(null)}
      />}
      {deleteCandidate && <DeleteDocumentDialog
        document={deleteCandidate}
        isReferenced={sessions.some((session) => session.documentIds.includes(deleteCandidate.id) || [
          session.bindingSnapshot?.primaryResume.id,
          ...(session.bindingSnapshot?.supplementaryResumes.map((item) => item.id) ?? []),
          session.bindingSnapshot?.jobDescription.id
        ].includes(deleteCandidate.id))}
        onCancel={() => setDeleteCandidate(null)}
        onRemove={(mode) => {
          removeDocument(deleteCandidate.id, mode)
          setDeleteCandidate(null)
          if (previewRequestState?.documentId === deleteCandidate.id) setPreviewRequestState(null)
        }}
      />}
    </div>
  )
}

function DocumentCollection({ type, title, description, documents, onPreview, onRemove, onTypeChange }: {
  type: 'resume' | 'job-description' | 'supporting'
  title: string
  description: string
  documents: KnowledgeDocument[]
  onPreview: (document: KnowledgeDocument) => void
  onRemove: (document: KnowledgeDocument) => void
  onTypeChange: (document: KnowledgeDocument, type: KnowledgeDocument['type']) => void
}): JSX.Element {
  return (
    <section className={`document-collection ${type}`} data-testid={`document-collection-${type}`} aria-label={title}>
      <header>
        <div><span className="eyebrow">{type === 'resume' ? '候选人资料' : type === 'job-description' ? '目标岗位' : '补充参考'}</span><h2>{title}</h2><p>{description}</p></div>
        <span>{documents.length} 份</span>
      </header>
      {documents.length ? <div className="document-grid">
        {documents.map((document) => <DocumentCard key={document.id} document={document} onPreview={() => onPreview(document)} onRemove={() => onRemove(document)} onTypeChange={(nextType) => onTypeChange(document, nextType)} />)}
      </div> : <div className="document-collection-empty">{type === 'resume' ? '尚未导入简历。导入后系统会在此处自动归类。' : '尚未导入岗位 JD。导入后系统会在此处自动归类。'}</div>}
    </section>
  )
}

type ProfileDetailKind = 'facts' | 'inferences' | 'training'

interface TrainingQuestionDetail {
  sessionId: string
  sessionTitle: string
  question: string
  improvements: string[]
  preparationItems: string[]
}

function collectTrainingQuestionDetails(sessions: InterviewSession[]): TrainingQuestionDetail[] {
  return sessions.filter((session) => session.endedAt).flatMap((session) => reviewSession(session).rounds
    .filter((round) => round.improvements.length || round.preparationItems.length)
    .map((round) => ({
      sessionId: session.id,
      sessionTitle: session.title,
      question: round.question,
      improvements: round.improvements,
      preparationItems: round.preparationItems
    })))
}

function UserProfilePanel({ profile, sessions, onUpdateSettings, onSaveManualNotes, onRefresh, onRestore, onClear, onOpenSource }: {
  profile: UserProfile
  sessions: InterviewSession[]
  onUpdateSettings: (patch: Pick<UserProfile, 'autoUpdateFromResumes' | 'autoUpdateFromReviews'>) => void
  onSaveManualNotes: (notes: string[]) => void
  onRefresh: () => void
  onRestore: (revision: number) => void
  onClear: () => void
  onOpenSource: (id: string) => void
}): JSX.Element {
  const [notesDraft, setNotesDraft] = useState(profile.manualNotes.join('\n'))
  const [clearConfirm, setClearConfirm] = useState(false)
  const [previewRevision, setPreviewRevision] = useState<ProfileRevisionSnapshot | null>(null)
  const [detailKind, setDetailKind] = useState<ProfileDetailKind | null>(null)
  useEffect(() => setNotesDraft(profile.manualNotes.join('\n')), [profile.manualNotes])
  const saveNotes = (): void => onSaveManualNotes(notesDraft.split('\n').map((item) => item.trim()).filter(Boolean))
  const trainingQuestions = useMemo(() => collectTrainingQuestionDetails(sessions), [sessions])
  return (
    <section className="panel user-profile-panel" aria-label="用户画像">
      <header><div><span className="eyebrow">本地用户画像</span><h2>可追溯的资料摘要</h2><p>只从本机简历、你确认的编辑与已保存的复盘结构化结果更新；模型生成的回答不会自动成为事实。</p></div><div className="profile-version"><b>V{profile.revision}</b><span>{profile.updatedAt ? new Date(profile.updatedAt).toLocaleString() : '尚未生成'}</span></div></header>
      <div className="profile-controls"><label><input type="checkbox" checked={profile.autoUpdateFromResumes} onChange={(event) => onUpdateSettings({ autoUpdateFromResumes: event.target.checked, autoUpdateFromReviews: profile.autoUpdateFromReviews })} />随简历更新</label><label><input type="checkbox" checked={profile.autoUpdateFromReviews} onChange={(event) => onUpdateSettings({ autoUpdateFromResumes: profile.autoUpdateFromResumes, autoUpdateFromReviews: event.target.checked })} />随面试复盘更新</label><button className="secondary-button" onClick={onRefresh}><RefreshCw size={13} />立即刷新</button><button className={`text-button profile-clear ${clearConfirm ? 'confirm' : ''}`} onClick={() => { if (clearConfirm) { onClear(); setClearConfirm(false) } else setClearConfirm(true) }}>{clearConfirm ? '确认删除画像' : '删除画像'}</button></div>
      <div className="profile-columns">
        <article><h3>资料原文片段 <span>{profile.documentedFacts.length}</span></h3><p className="profile-card-intro">从本地简历提取的可追溯依据；每条都能打开原文位置。</p>{profile.documentedFacts.length ? <><ul className="profile-fact-list">{profile.documentedFacts.slice(0, 2).map((fact) => <li key={fact.id}><button onClick={() => onOpenSource(fact.sourceDocumentId)} title="打开对应资料原文"><b>{fact.sourceShortId} · V{fact.sourceVersion}</b><span>{fact.text}</span></button></li>)}</ul><button className="text-button profile-detail-button" onClick={() => setDetailKind('facts')}>查看全部 {profile.documentedFacts.length} 条</button></> : <p>导入或更新简历后会在这里生成带来源的片段。</p>}</article>
        <article><h3>资料范围推断 <span>{profile.inferences.length}</span></h3><p className="profile-card-intro">依据多份本地资料归纳覆盖范围，不等同于能力评级或原文事实。</p>{profile.inferences.length ? <><ul>{profile.inferences.slice(0, 2).map((item) => <li key={item.id}><b>推断</b><span>{item.text}</span></li>)}</ul><button className="text-button profile-detail-button" onClick={() => setDetailKind('inferences')}>查看推断依据与全部内容</button></> : <p>尚无可用于归纳的本地简历。</p>}</article>
        <article><h3>训练线索 <span>{profile.trainingSignals.length}</span></h3><p className="profile-card-intro">从已保存复盘中提取练习重点；每项都会落到具体面试题目。</p>{profile.trainingSignals.length ? <>{trainingQuestions.length ? <ul>{trainingQuestions.slice(0, 2).map((item) => <li key={`${item.sessionId}:${item.question}`}><b>{item.sessionTitle} · 具体题目</b><span>{item.question}</span></li>)}</ul> : <p>这批早期线索没有保存题目级链接，不能反推出具体问题；新的复盘会自动保存题目关联。</p>}<button className="text-button profile-detail-button" onClick={() => setDetailKind('training')}>{trainingQuestions.length ? `查看 ${trainingQuestions.length} 道关联题目` : `查看 ${profile.trainingSignals.length} 条历史线索`}</button></> : <p>默认关闭“随面试复盘更新”；开启后会保存具体题目与练习方向。</p>}</article>
      </div>
      <div className="profile-notes"><label>我的补充备注 <small>只保存在本机；保存会生成可回退的画像版本</small><textarea aria-label="我的补充备注" value={notesDraft} onChange={(event) => setNotesDraft(event.target.value)} placeholder="每行一条，例如：优先练习结构化表达；不将学生项目表述为正式工作经历。" rows={3} /></label><button className="secondary-button" onClick={saveNotes}>保存备注</button></div>
      {profile.revisions.length > 0 && <details className="profile-history"><summary>画像版本历史（{profile.revisions.length}） <small>保留最近 12 个可回退版本</small></summary><div className="profile-history-list">{profile.revisions.map((revision) => <article className="profile-history-item" data-testid="profile-history-item" key={`${revision.revision}-${revision.updatedAt}`}><div><strong>V{revision.revision}</strong><span>{new Date(revision.updatedAt).toLocaleString()} · {profileRevisionReason(revision.reason)}</span><p>{profileRevisionSummary(revision)}</p><div className="profile-revision-keywords">{profileRevisionKeywords(revision).map((keyword) => <span key={keyword}>{keyword}</span>)}</div></div><div className="profile-history-actions"><button className="text-button" onClick={() => setPreviewRevision(revision)}>查看</button><button className="text-button" onClick={() => onRestore(revision.revision)}>回退</button></div></article>)}</div></details>}
      {previewRevision && <ProfileRevisionPreview revision={previewRevision} onClose={() => setPreviewRevision(null)} onOpenSource={onOpenSource} />}
      {detailKind && <ProfileDetailDialog kind={detailKind} profile={profile} trainingQuestions={trainingQuestions} onClose={() => setDetailKind(null)} onOpenSource={onOpenSource} />}
    </section>
  )
}

function ProfileDetailDialog({ kind, profile, trainingQuestions, onClose, onOpenSource }: { kind: ProfileDetailKind; profile: UserProfile; trainingQuestions: TrainingQuestionDetail[]; onClose: () => void; onOpenSource: (documentId: string) => void }): JSX.Element {
  const title = kind === 'facts' ? '资料原文片段' : kind === 'inferences' ? '资料范围推断' : '训练线索 · 具体题目'
  return createPortal(
    <div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose() }}>
      <aside className="profile-revision-dialog profile-detail-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <header><div><span className="eyebrow">本地用户画像</span><h2>{title}</h2><p>{kind === 'facts' ? '每条片段均可回到对应简历原文。' : kind === 'inferences' ? '每条推断展示生成它的资料范围；它不是能力评级。' : '每个训练方向都明确标出对应面试与题目，不再只显示笼统数量。'}</p></div><button className="icon-button" title="关闭详情" aria-label="关闭详情" onClick={onClose}><X size={17} /></button></header>
        <div className="profile-revision-preview profile-detail-list">
          {kind === 'facts' && <section><header><h3>全部资料原文片段</h3><span>{profile.documentedFacts.length} 条</span></header>{profile.documentedFacts.length ? <ul>{profile.documentedFacts.map((fact) => <li key={fact.id}><button onClick={() => onOpenSource(fact.sourceDocumentId)} title="打开对应资料原文"><b>{fact.sourceShortId} · V{fact.sourceVersion} · {PROFILE_CATEGORY_LABELS[fact.category]}</b><span>{fact.text}</span></button></li>)}</ul> : <p>尚无资料原文片段。</p>}</section>}
          {kind === 'inferences' && <section><header><h3>全部资料范围推断</h3><span>{profile.inferences.length} 条</span></header>{profile.inferences.length ? <ul>{profile.inferences.map((item) => <li key={item.id}><b>推断依据：{item.basis.join('、') || '本地资料'}</b><span>{item.text}</span></li>)}</ul> : <p>尚无资料范围推断。</p>}</section>}
          {kind === 'training' && <section><header><h3>需要练习的具体题目</h3><span>{trainingQuestions.length} 题</span></header>{trainingQuestions.length ? <div className="training-question-list">{trainingQuestions.map((item) => <article key={`${item.sessionId}:${item.question}`}><span>{item.sessionTitle}</span><strong>{item.question}</strong><div><b>建议改进</b><ul>{item.improvements.map((entry) => <li key={entry}>{entry}</li>)}</ul></div><div><b>后续准备</b><ul>{item.preparationItems.map((entry) => <li key={entry}>{entry}</li>)}</ul></div></article>)}</div> : profile.trainingSignals.length ? <div className="profile-legacy-training"><strong>历史线索未保存题目关联</strong><p>以下为早期版本留下的摘要，原记录没有题目 ID，因此系统不会猜测它对应哪一道题。完成新复盘后会自动替换为可追溯的题目级记录。</p><ul>{profile.trainingSignals.map((item) => <li key={item}>{item}</li>)}</ul></div> : <p>暂未找到已保存复盘中的具体训练题目。开启“随面试复盘更新”并完成一场面试后会显示在这里。</p>}</section>}
        </div>
      </aside>
    </div>,
    globalThis.document.body
  )
}

function ProfileRevisionPreview({ revision, onClose, onOpenSource }: { revision: ProfileRevisionSnapshot; onClose: () => void; onOpenSource: (documentId: string) => void }): JSX.Element {
  const keywords = profileRevisionKeywords(revision)
  return createPortal(
    <div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose() }}>
      <aside className="profile-revision-dialog" role="dialog" aria-modal="true" aria-label={`画像版本 V${revision.revision} 预览`}>
        <header><div><span className="eyebrow">画像历史版本</span><h2>V{revision.revision} 内容预览</h2><p>{new Date(revision.updatedAt).toLocaleString()} · {profileRevisionReason(revision.reason)}</p></div><button className="icon-button" title="关闭版本预览" aria-label="关闭版本预览" onClick={onClose}><X size={17} /></button></header>
        <div className="profile-revision-summary"><p>{profileRevisionSummary(revision)}</p><div className="profile-revision-keywords">{keywords.length ? keywords.map((keyword) => <span key={keyword}>{keyword}</span>) : <span>暂无关键词</span>}</div></div>
        <div className="profile-revision-preview">
          <section><header><h3>资料原文片段</h3><span>{revision.documentedFacts.length} 条</span></header>{revision.documentedFacts.length ? <ul>{revision.documentedFacts.map((fact) => <li key={fact.id}><button onClick={() => onOpenSource(fact.sourceDocumentId)} title="打开对应资料原文"><b>{fact.sourceShortId} · V{fact.sourceVersion}</b><span>{fact.text}</span></button></li>)}</ul> : <p>该版本没有保存资料原文片段。</p>}</section>
          <section><header><h3>资料范围推断</h3><span>{revision.inferences.length} 条</span></header>{revision.inferences.length ? <ul>{revision.inferences.map((item) => <li key={item.id}><b>推断</b><span>{item.text}</span></li>)}</ul> : <p>该版本没有资料范围推断。</p>}</section>
          <section><header><h3>训练线索</h3><span>{revision.trainingSignals.length} 条</span></header>{revision.trainingSignals.length ? <ul>{revision.trainingSignals.map((item) => <li key={item}>{item}</li>)}</ul> : <p>该版本没有训练线索。</p>}</section>
          <section><header><h3>补充备注</h3><span>{revision.manualNotes.length} 条</span></header>{revision.manualNotes.length ? <ul>{revision.manualNotes.map((item) => <li key={item}>{item}</li>)}</ul> : <p>该版本没有补充备注。</p>}</section>
        </div>
      </aside>
    </div>,
    globalThis.document.body
  )
}

function DocumentCard({
  document,
  onPreview,
  onRemove,
  onTypeChange
}: {
  document: KnowledgeDocument
  onPreview: () => void
  onRemove: () => void
  onTypeChange: (type: KnowledgeDocument['type']) => void
}): JSX.Element {
  const assessment = assessDocument(document)
  const extraction = document.extraction
  const preview = documentFilePreview(document)
  return (
    <article className={`document-card ${assessment.readiness}`} data-testid="document-card">
      <DocumentFilePreview document={document} />
      <div className="document-info">
        <div className="document-title-row"><strong title={document.name}>{document.name}</strong><span className={`document-file-kind ${preview.kind}`}>{preview.description}</span><span className="document-type-chip">{TYPE_LABELS[document.type]}</span><span className={`document-readiness ${assessment.readiness}`} data-testid={`document-status-${document.id}`}>{assessment.label}</span></div>
        <span><b className="document-short-id">{document.shortId || document.id}</b> · V{document.version || 1} · {document.content.length.toLocaleString()} 个字符 · AI 可读取</span>
        <p>{documentPreviewExcerpt(document.content) || '尚未提取到可显示文字。'}</p>
        {extraction && <span className="extraction-meta">{extractionLabel(document)} · {extraction.pageCount} 页{extraction.ocrPages.length ? ` · OCR ${extraction.ocrPages.length} 页` : ''}{extraction.cachedPages.length ? ` · 缓存 ${extraction.cachedPages.length} 页` : ''}{extraction.failedPages.length ? ` · 失败 ${extraction.failedPages.join('、')} 页` : ''}</span>}
      </div>
      <div className="document-actions">
        <button className="secondary-button document-preview-trigger" title={`预览 ${document.name} 的 AI 读取内容`} onClick={onPreview}><Eye size={14} />查看内容</button>
        <select
          value={document.type}
          aria-label={`修改 ${document.name} 类型`}
          onChange={(event) => onTypeChange(event.target.value as KnowledgeDocument['type'])}
        >
          {Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <button className="icon-button danger" title="删除资料" aria-label={`删除 ${document.name}`} onClick={onRemove}><Trash2 size={16} /></button>
    </article>
  )
}

function DocumentPreview({ document, initialSearch, onUpdate, onCreateRevision, onClose }: { document: KnowledgeDocument; initialSearch?: string; onUpdate: (patch: Partial<KnowledgeDocument>) => void; onCreateRevision: (patch: Pick<KnowledgeDocument, 'name' | 'content'>) => KnowledgeDocument | undefined; onClose: () => void }): JSX.Element {
  const assessment = assessDocument(document)
  const extraction = document.extraction
  const [searchTerm, setSearchTerm] = useState(initialSearch ?? '')
  const [sourceStatus, setSourceStatus] = useState<DocumentSourceStatus | null>(null)
  const [sourceAction, setSourceAction] = useState<DocumentOpenResult | null>(null)
  const [openingSource, setOpeningSource] = useState(false)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [metadataSaved, setMetadataSaved] = useState(false)
  const [jobMetadata, setJobMetadata] = useState(() => document.metadata?.jobDescription ?? { companyName: '', jobRequirements: '' })
  const [activeTab, setActiveTab] = useState<'smart' | 'full' | 'source'>(initialSearch ? 'full' : 'smart')
  const [editingVersion, setEditingVersion] = useState(false)
  const [draftName, setDraftName] = useState(document.name)
  const [draftContent, setDraftContent] = useState(document.content)
  const [revisionMessage, setRevisionMessage] = useState('')
  const contentRef = useRef<HTMLPreElement>(null)
  const matches = useMemo(() => findDocumentTextMatches(document.content, searchTerm), [document.content, searchTerm])
  const jdBindingReady = Boolean(jobMetadata.companyName.trim())
  const jdBindingStatus = !jdBindingReady
    ? '待补充公司 · 展开编辑'
    : jobMetadata.source?.startsWith('local-structured-') ? '已自动分类 · 展开校对' : '已填写 · 展开编辑'

  useEffect(() => {
    setSearchTerm(initialSearch ?? '')
    setMetadataSaved(false)
    setJobMetadata(document.metadata?.jobDescription ?? { companyName: '', jobRequirements: '' })
    setActiveTab(initialSearch ? 'full' : 'smart')
    setEditingVersion(false)
    setDraftName(document.name)
    setDraftContent(document.content)
    setRevisionMessage('')
  }, [document.id, initialSearch])

  useEffect(() => {
    let canceled = false
    void window.interviewApi.documents.sourceStatus(document.path).then((status) => {
      if (!canceled) setSourceStatus(status)
    }).catch(() => {
      if (!canceled) setSourceStatus({ state: 'missing', message: '无法检查原始文件位置，但已保存的提取文字仍可查看。' })
    })
    return () => { canceled = true }
  }, [document.path])

  useEffect(() => {
    if (!matches.length) return
    const mark = contentRef.current?.querySelector('mark')
    mark?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [matches])

  const openOriginal = async (): Promise<void> => {
    setOpeningSource(true)
    try {
      setSourceAction(await window.interviewApi.documents.openOriginal(document.path))
    } catch (error) {
      setSourceAction({ opened: false, message: error instanceof Error ? error.message : '无法打开原始文件。' })
    } finally {
      setOpeningSource(false)
    }
  }

  const copyContent = async (): Promise<void> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(document.content)
      } else {
        const textArea = globalThis.document.createElement('textarea')
        textArea.value = document.content
        textArea.setAttribute('readonly', '')
        textArea.style.position = 'fixed'
        textArea.style.opacity = '0'
        globalThis.document.body.append(textArea)
        textArea.select()
        const copied = globalThis.document.execCommand('copy')
        textArea.remove()
        if (!copied) throw new Error('系统拒绝了复制操作')
      }
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  const saveJobMetadata = (): void => {
    onUpdate({ metadata: { ...document.metadata, jobDescription: { ...jobMetadata, source: 'user-edited' } } })
    setMetadataSaved(true)
  }

  const saveRevision = (): void => {
    if (!draftContent.trim()) { setRevisionMessage('正文不能为空，未创建新版本。'); return }
    const revision = onCreateRevision({ name: draftName.trim() || document.name, content: draftContent.trim() })
    if (!revision) { setRevisionMessage('未能创建新版本，请重试。'); return }
    setRevisionMessage(`已创建 ${revision.shortId || revision.id}（V${revision.version || 1}），原版本保持不变。`)
  }

  return createPortal(
    <div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose() }}>
      <aside className="document-preview-drawer" role="dialog" aria-modal="true" aria-label={`${document.name} 的 AI 读取内容`}>
        <header>
          <div>
            <span className="eyebrow">AI 读取内容</span>
            <h2>{document.name}</h2>
            <p>以下文字与 AI 检索使用的本机资料正文完全一致。</p>
            <p>短编号用于开始面试前的绑定；资料与版本信息仅保存在本机。</p>
          </div>
          <button className="icon-button" title="关闭资料预览" aria-label="关闭资料预览" onClick={onClose}><X size={17} /></button>
        </header>
        <div className="document-preview-meta">
          <span><b>资料类型</b>{TYPE_LABELS[document.type]}</span>
          <span><b>资料编号</b><code>{document.shortId || document.id}</code></span>
          <span><b>版本</b>V{document.version || 1}</span>
          <span><b>解析方式</b>{extractionLabel(document)}</span>
          <span><b>可读文字</b>{document.content.length.toLocaleString()} 字符</span>
          <span><b>资料状态</b><i className={assessment.readiness}>{assessment.label}</i></span>
          {extraction && <span><b>页数</b>{extraction.pageCount} 页{extraction.ocrPages.length ? ` · OCR ${extraction.ocrPages.join('、')}` : ''}</span>}
          {typeof extraction?.averageConfidence === 'number' && <span><b>OCR 可信度</b>{Math.round(extraction.averageConfidence * 100)}%</span>}
        </div>
        {assessment.reasons.length > 0 && <div className="document-preview-warning"><CircleAlert size={16} /><div><strong>{assessment.summary}</strong>{assessment.reasons.map((reason) => <span key={reason}>{reason}</span>)}</div></div>}
        {document.type === 'job-description' && <details className="jd-metadata-editor" aria-label="JD 绑定信息">
          <summary>
            <div><span className="eyebrow">开始面试前必填</span><h3>JD 绑定信息</h3><p>公司名称用于确认这份 JD 可以被绑定；导入文字会先在本机自动分类，岗位需求为选填。</p></div>
            <span className={`jd-metadata-completeness ${jdBindingReady ? 'complete' : 'incomplete'}`}>{jdBindingStatus}</span>
          </summary>
          <div className="jd-metadata-body">
            <div className="jd-metadata-grid">
              <label>公司名称 <em>必填</em><input aria-label="公司名称" value={jobMetadata.companyName} onChange={(event) => setJobMetadata({ ...jobMetadata, companyName: event.target.value })} placeholder="例如：某科技公司" /></label>
              <label>岗位名称 <small>选填</small><input aria-label="岗位名称" value={jobMetadata.jobTitle ?? ''} onChange={(event) => setJobMetadata({ ...jobMetadata, jobTitle: event.target.value })} placeholder="例如：产品经理" /></label>
              <label className="wide">岗位职责 <small>本机识别，可编辑</small><textarea aria-label="岗位职责" value={jobMetadata.responsibilities ?? ''} onChange={(event) => setJobMetadata({ ...jobMetadata, responsibilities: event.target.value })} placeholder="自动识别岗位职责；未识别时可手动补充" rows={4} /></label>
              <label className="wide">岗位需求 <small>选填 · 本机分类，可编辑</small><textarea aria-label="岗位需求" value={jobMetadata.jobRequirements} onChange={(event) => setJobMetadata({ ...jobMetadata, jobRequirements: event.target.value })} placeholder="自动识别任职要求与关键技能；未识别时可手动补充" rows={4} /></label>
              <label>部门 <small>选填</small><input aria-label="部门" value={jobMetadata.department ?? ''} onChange={(event) => setJobMetadata({ ...jobMetadata, department: event.target.value })} /></label>
              <label>职级 / 级别 <small>选填</small><input aria-label="职级 / 级别" value={jobMetadata.seniority ?? ''} onChange={(event) => setJobMetadata({ ...jobMetadata, seniority: event.target.value })} /></label>
              <label>工作地点 <small>选填</small><input aria-label="工作地点" value={jobMetadata.location ?? ''} onChange={(event) => setJobMetadata({ ...jobMetadata, location: event.target.value })} /></label>
              <label>薪酬范围 <small>选填</small><input aria-label="薪酬范围" value={jobMetadata.salary ?? ''} onChange={(event) => setJobMetadata({ ...jobMetadata, salary: event.target.value })} /></label>
              <label className="wide">其他项 <small>未能可靠归类的原文，可编辑</small><textarea aria-label="其他项" value={jobMetadata.other ?? ''} onChange={(event) => setJobMetadata({ ...jobMetadata, other: event.target.value })} placeholder="系统会保留无法确定分类的内容，供你核对或补充" rows={4} /></label>
            </div>
            <div className="jd-metadata-actions"><button className="secondary-button" onClick={saveJobMetadata}>保存 JD 信息</button>{metadataSaved && <span>已保存在本机，开始面试前会再次校验。</span>}</div>
          </div>
        </details>}
        <nav className="document-preview-tabs" aria-label="资料查看方式">
          <button className={activeTab === 'smart' ? 'active' : ''} onClick={() => setActiveTab('smart')}>智能视图</button>
          <button className={activeTab === 'full' ? 'active' : ''} onClick={() => setActiveTab('full')}>AI 读取全文</button>
          <button className={activeTab === 'source' ? 'active' : ''} onClick={() => setActiveTab('source')}>原始文件</button>
        </nav>
        {activeTab === 'smart' && <StructuredDocumentView document={document} onUpdate={onUpdate} />}
        {activeTab === 'source' && <section className={`document-source-status source-tab ${sourceStatus?.state ?? 'checking'}`}>
          <div><strong>原始文件</strong><span>{sourceStatus?.state === 'available' ? '可用' : sourceStatus?.state === 'missing' ? '不可用' : sourceStatus?.state === 'untracked' ? '未记录位置' : '正在检查'}</span></div>
          <p>{sourceAction?.message ?? sourceStatus?.message ?? '正在检查原始文件位置…'}</p>
          <button className="secondary-button" disabled={sourceStatus?.state !== 'available' || openingSource} onClick={() => void openOriginal()}><ExternalLink size={13} />{openingSource ? '正在打开…' : '打开原始文件'}</button>
        </section>}
        {activeTab === 'full' && <section className="document-preview-content-wrap">
          <div className="document-preview-content-head"><strong>AI 可读取的完整文字</strong><div><span>本地存储 · 不会上传到产品服务器</span>{!editingVersion && <button className="text-button document-preview-copy" onClick={() => void copyContent()}><Copy size={12} />{copyState === 'copied' ? '已复制全文' : copyState === 'failed' ? '复制失败，请重试' : '复制全文'}</button>}</div></div>
          {editingVersion ? <div className="document-version-editor"><p>正文编辑会另存为新版本；已被历史会话使用的版本不会被改写。</p><label>版本名称<input aria-label="版本名称" value={draftName} onChange={(event) => setDraftName(event.target.value)} /></label><label>版本正文<textarea aria-label="版本正文" value={draftContent} onChange={(event) => setDraftContent(event.target.value)} rows={15} /></label><div><button className="secondary-button" onClick={() => setEditingVersion(false)}>取消</button><button className="primary-button" onClick={saveRevision}>创建新版本</button>{revisionMessage && <small>{revisionMessage}</small>}</div></div> : <><div className="document-preview-full-actions"><button className="secondary-button" onClick={() => setEditingVersion(true)}>编辑并创建新版本</button></div><label className="document-preview-search"><Search size={14} /><input aria-label="搜索 AI 读取内容" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="搜索姓名、项目、技能或引用片段" /><small>{searchTerm ? matches.length ? `已定位 ${matches.length}${matches.length === 80 ? '+' : ''} 处` : '未找到匹配内容' : '搜索会在正文中高亮匹配文字'}</small></label><pre ref={contentRef} data-testid="document-preview-content"><HighlightedDocumentContent content={document.content} matches={matches} /></pre></>}
        </section>}
      </aside>
    </div>,
    globalThis.document.body
  )
}

function StructuredDocumentView({ document, onUpdate }: { document: KnowledgeDocument; onUpdate: (patch: Partial<KnowledgeDocument>) => void }): JSX.Element {
  const structure = structureForDocument(document.content, document.type, document.metadata?.structure)
  const labels = document.type === 'job-description' ? JD_SECTION_LABELS : RESUME_SECTION_LABELS
  const supportedKinds = Object.entries(labels) as Array<[DocumentSectionKind, string]>
  const updateBlock = (id: string, patch: Partial<Pick<DocumentStructuredBlock, 'kind' | 'title'>>): void => {
    onUpdate({
      metadata: {
        ...document.metadata,
        structure: { ...structure, blocks: structure.blocks.map((block) => block.id === id ? { ...block, ...patch, needsReview: patch.kind ? false : block.needsReview } : block) }
      }
    })
  }
  const grouped = supportedKinds.flatMap(([kind, label]) => {
    const blocks = structure.blocks.filter((block) => block.kind === kind)
    return blocks.length ? [{ kind, label, blocks }] : []
  })
  // A preview must never look empty merely because a legacy or interrupted import carried
  // an incompatible structure.  The original OCR text remains the source of truth and is
  // surfaced as a reviewable fallback until the user assigns a more specific category.
  const fallbackKind = document.type === 'job-description' ? 'other' : 'pending'
  const groups = grouped.length || !document.content.trim()
    ? grouped
    : [{
        kind: fallbackKind,
        label: document.type === 'job-description' ? '其他 JD 内容' : '待确认内容',
        blocks: [{
          id: 'preview-fallback', kind: fallbackKind, title: '已识别正文（请确认分类）', text: document.content,
          sourceStart: 0, sourceEnd: document.content.length, sourcePages: [], confidence: 0.3, needsReview: true
        }]
      }]
  return (
    <section className="structured-document-view" aria-label="智能视图">
      <header><div><span className="eyebrow">本机结构化识别</span><h3>按资料类别分块</h3><p>根据明确标题与相邻文字整理为可编辑区块；无法确定的文字会完整保留并标记为待确认，不会补写经历或岗位要求。</p></div><span>{structure.blocks.length} 个区块</span></header>
      <div className="structured-document-list">
        {!groups.length && <section className="structured-document-empty" data-testid="structured-document-empty"><strong>没有可显示的资料正文</strong><p>这份历史资料没有保存可读取文字。请重新导入原始文件；如果是扫描件或图片，请先准备本地 OCR 后再导入。</p></section>}
        {groups.map((group) => <section className="structured-document-category" data-testid={`structured-category-${group.kind}`} key={group.kind}>
          <header><strong>{group.label}</strong><span>{group.blocks.length} 个区块</span></header>
          <div>{group.blocks.map((block) => <article className={`structured-document-block ${block.needsReview ? 'needs-review' : ''}`} key={block.id}>
            <div className="structured-document-block-head"><select aria-label={`调整 ${block.title} 分类`} value={block.kind} onChange={(event) => updateBlock(block.id, { kind: event.target.value as DocumentSectionKind })}>{supportedKinds.map(([value, sectionLabel]) => <option key={value} value={value}>{sectionLabel}</option>)}</select><input aria-label={`编辑 ${block.title} 标题`} value={block.title} onChange={(event) => updateBlock(block.id, { title: event.target.value })} /><span>{block.needsReview ? '待确认' : `识别 ${Math.round(block.confidence * 100)}%`}</span></div>
            <pre>{block.text}</pre>
            <footer><span>{block.sourcePages.length ? `原文第 ${block.sourcePages.join('、')} 页` : '原文位置已记录'}</span><span>字符 {block.sourceStart + 1}–{block.sourceEnd}</span></footer>
          </article>)}</div>
        </section>)}
      </div>
    </section>
  )
}

function DeleteDocumentDialog({ document, isReferenced, onCancel, onRemove }: { document: KnowledgeDocument; isReferenced: boolean; onCancel: () => void; onRemove: (mode: 'library-only' | 'everywhere') => void }): JSX.Element {
  return createPortal(
    <div className="document-preview-layer" role="presentation">
      <aside className="delete-document-dialog" role="dialog" aria-modal="true" aria-label={`删除 ${document.name}`}>
        <CircleAlert size={22} />
        <div><span className="eyebrow">删除资料</span><h2>{document.name}</h2><p>{isReferenced ? '这份资料已被至少一场面试引用。请选择是否保留历史会话中的资料快照。' : '删除后不会影响其他资料；原始文件不会被删除。'}</p></div>
        <div className="delete-document-actions">
          <button className="secondary-button" onClick={onCancel}>取消</button>
          <button className="secondary-button" onClick={() => onRemove('library-only')}>{isReferenced ? '仅移出资料库，保留会话快照' : '移出资料库'}</button>
          {isReferenced && <button className="danger-button" onClick={() => onRemove('everywhere')}>彻底删除关联快照</button>}
        </div>
      </aside>
    </div>,
    globalThis.document.body
  )
}

function HighlightedDocumentContent({ content, matches }: { content: string; matches: Array<{ start: number; end: number }> }): JSX.Element {
  if (!matches.length) return <>{content}</>
  const nodes: JSX.Element[] = []
  let cursor = 0
  matches.forEach((match, index) => {
    if (match.start > cursor) nodes.push(<span key={`text-${index}`}>{content.slice(cursor, match.start)}</span>)
    nodes.push(<mark key={`match-${index}`}>{content.slice(match.start, match.end)}</mark>)
    cursor = match.end
  })
  if (cursor < content.length) nodes.push(<span key="text-end">{content.slice(cursor)}</span>)
  return <>{nodes}</>
}
