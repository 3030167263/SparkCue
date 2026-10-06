export function AnswerDraftNotice({ status, failed, retry }: { status: string; failed: boolean; retry(): void }): JSX.Element {
  return <div className="answer-draft-notice" data-testid="answer-draft-status" role="status">
    <span>{status}</span>{failed && <button className="secondary-button" onClick={retry}>重试保存草稿</button>}
  </div>
}
