import { useEffect, useRef, useState } from 'react'
import type { InterviewProject } from '../../../shared/types'
import type { QuestionGenerationInput, QuestionGenerationSelection } from '../../../shared/questionGeneration'
import { QuestionGenerationTask, type QuestionGenerationUiState } from '../services/questionGenerationTask'
import { useAppStore } from '../store/appStore'
import { purposeModel } from '../../../shared/modelCatalog'

export function useQuestionGeneration(project: InterviewProject, selection: QuestionGenerationSelection) {
  const providers = useAppStore((state) => state.providers)
  const settings = useAppStore((state) => state.settings)
  const selected = purposeModel({ providers, settings }, 'questions')
  const connection = providers.find((item) => item.id === selected.providerId)
  const provider = connection ? { ...connection, model: selected.modelId } : undefined
  const cards = useAppStore((state) => state.capabilityCards)
  const capabilities = useAppStore((state) => state.jobCapabilities)
  const [method, setMethodState] = useState<QuestionGenerationInput['method']>('model')
  const [forceRegenerate, setForceRegenerateState] = useState(true)
  const [bankSelections, setBankSelections] = useState<QuestionGenerationInput['bankSelections']>([])
  const [state, setState] = useState<QuestionGenerationUiState>({ busy: false, message: '' })
  const selectionScope = JSON.stringify([project.id, project.currentSnapshotId, selection])
  const previousSelection = useRef(selectionScope)
  const scope = JSON.stringify([project.id, project.currentSnapshotId, selection, method, forceRegenerate, bankSelections, provider,
    cards.filter((item) => item.projectId === project.id).map((item) => [item.id, item.updatedAt]),
    capabilities.filter((item) => item.projectId === project.id).map((item) => [item.id, item.updatedAt])])
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const mounted = useRef(true)
  const taskRef = useRef<QuestionGenerationTask>()
  if (!taskRef.current) taskRef.current = new QuestionGenerationTask({
    api: window.interviewApi.questions,
    persist: () => useAppStore.getState().persist(true),
    scope: () => scopeRef.current,
    changed: (next) => { if (mounted.current) setState(next) }
  })
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; taskRef.current?.cancel(false) }
  }, [])
  useEffect(() => {
    taskRef.current?.cancel()
    setState({ busy: false, message: '' })
  }, [scope])
  useEffect(() => {
    if (previousSelection.current !== selectionScope) { previousSelection.current = selectionScope; setBankSelections([]) }
  }, [selectionScope])
  const run = (previewOnly = false) => taskRef.current!.run({
    requestId: crypto.randomUUID(), projectId: project.id, snapshotId: project.currentSnapshotId ?? '',
    method, selection, forceRegenerate, reuseOnly: !forceRegenerate, bankSelections
  }, previewOnly)
  return {
    ...state, method, forceRegenerate, provider, bankSelections,
    setBankSelections: (choices: NonNullable<QuestionGenerationInput['bankSelections']>) => { taskRef.current!.cancel(); setBankSelections(choices) },
    generate: () => run(), preview: () => run(true), cancel: () => taskRef.current!.cancel(),
    setMethod: (value: QuestionGenerationInput['method']) => { taskRef.current!.cancel(); setMethodState(value) },
    setForceRegenerate: (value: boolean) => { taskRef.current!.cancel(); setForceRegenerateState(value) },
    scope, isCurrent: (captured: string) => mounted.current && scopeRef.current === captured
  }
}
