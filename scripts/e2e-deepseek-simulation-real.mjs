import { _electron as electron } from 'playwright-core'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-deepseek-simulation-'))
const now = Date.now()
const answer = '我担任项目负责人，先访谈 26 名一线客服，再拆解 42 个高频意图，协调研发和设计上线；自动解决率从 50% 提升到 78%。'
let application

function assert(condition, message) { if (!condition) throw new Error(message) }

try {
  for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
  const sourceState = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = sourceState.providers.find((item) => item.id === 'deepseek')
  assert(provider, '未找到 DeepSeek 提供商配置')
  const resumeText = '# 项目经历\n我担任项目负责人，访谈 26 名一线客服，拆解 42 个高频意图，协调研发和设计上线。'
  const jdText = '# 岗位描述\n星云智研招聘 AI 产品经理，负责用户研究与跨团队交付。'
  const resume = { id: 'resume-sim-real', rootId: 'resume-sim-real', version: 1, shortId: 'CV-SIM-REAL', contentHash: 'resume-sim-hash', name: '模拟验收简历.md', type: 'resume', content: resumeText, createdAt: now - 1000 }
  const jd = { id: 'jd-sim-real', rootId: 'jd-sim-real', version: 1, shortId: 'JD-SIM-REAL', contentHash: 'jd-sim-hash', name: '模拟验收JD.md', type: 'job-description', content: jdText, createdAt: now - 900, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: jdText } } }
  const snapshotDocument = (document) => ({ id: document.id, rootId: document.rootId, shortId: document.shortId, version: 1, name: document.name, type: document.type, contentHash: document.contentHash, content: document.content, metadata: document.metadata })
  const snapshot = { id: 'snapshot-sim-real', revision: 1, reason: 'created', primaryResume: snapshotDocument(resume), supplementaryResumes: [], jobDescription: snapshotDocument(jd), workMaterials: [], capturedAt: now - 800 }
  const question = {
    id: 'question-sim-real', order: 1, question: '请介绍一次你推动智能客服项目落地的经历。', questionType: 'behavioral',
    mainDirectionId: 'direction-sim-real', mainDirectionName: '项目推进', auxiliaryDirectionIds: [],
    directionWeights: [{ directionId: 'direction-sim-real', directionName: '项目推进', role: 'main', weight: 100 }],
    evaluationDimensions: [
      { id: 'role-clarity', label: '角色清晰度', type: 'general', weight: 34, required: true },
      { id: 'action-specificity', label: '行动具体度', type: 'general', weight: 33, required: true },
      { id: 'result-evidence', label: '结果与证据', type: 'general', weight: 33, required: true }
    ],
    sources: [{ type: 'user-direction', sourceId: 'direction-sim-real', label: '本场方向', detail: '项目推进真实经历' }],
    capabilityCardIds: [], difficulty: 'standard',
    timeBudget: { mainQuestionMs: 10_000, answerMs: 60_000, followUpMs: 40_000, totalMs: 110_000 },
    followUpRule: { maxRounds: 2, triggers: ['角色不清', '行动抽象', '结果缺失'], stopConditions: ['充分覆盖', '追问上限'] },
    coveredDimensionIds: [], uncoveredDimensionIds: ['role-clarity', 'action-specificity', 'result-evidence'], status: 'planned'
  }
  const plan = {
    id: 'plan-sim-real', projectId: 'project-sim-real', projectSnapshotId: snapshot.id,
    settings: { projectId: 'project-sim-real', round: 'professional', durationMinutes: 10, durationPreset: 10, difficulty: 'standard', directions: [{ id: 'direction-sim-real', name: '项目推进', enabled: true, importance: 'high', sourceType: 'user-added', sourceId: 'direction-sim-real', sourceLabel: '用户添加', historicalWeaknesses: [] }], advanced: { prioritizeCapabilityGaps: true, includeResumeRiskQuestions: false, repeatHistoricalWeaknesses: false, enablePressureFollowUps: false, maxQuestionMinutes: 3, evaluateExpression: false, verifyCapabilityCardConsistency: false } },
    questions: [question],
    preview: { durationMinutes: 10, openingReserveMs: 30_000, closingReserveMs: 30_000, difficulty: 'standard', round: 'professional', directions: [{ id: 'direction-sim-real', name: '项目推进', importance: 'high', questionCount: 1 }], mainQuestionRange: { min: 1, max: 1 }, followUpRange: { min: 0, max: 2 }, sourceCounts: { jdRequirements: 0, capabilityCards: 0, historicalWeaknesses: 0 }, warnings: [], blockingIssues: [] },
    confirmedAt: now - 500, createdAt: now - 700, updatedAt: now - 500
  }
  const project = {
    id: 'project-sim-real', name: '星云智研 · AI 产品经理', companyName: '星云智研', targetRole: 'AI 产品经理', round: '专业面',
    binding: { primaryResumeId: resume.id, supplementaryResumeIds: [], jobDescriptionId: jd.id, status: 'ready', analyzedAt: now - 800, issues: [] },
    workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: snapshot.id, snapshots: [snapshot],
    links: { capabilityCardIds: [], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: [plan.id], simulationSessionIds: ['session-sim-real'], formalSessionIds: [] },
    createdAt: now - 800, updatedAt: now - 500
  }
  const turn = { id: 'turn-sim-real', questionId: question.id, kind: 'main', prompt: question.question, actualAnswer: answer, inputMode: 'manual', voiceRecorded: false, startedAt: now - 200, completedAt: now - 100, durationMs: 100 }
  const session = {
    id: 'session-sim-real', projectId: project.id, projectSnapshotId: snapshot.id, planId: plan.id, planSnapshot: plan,
    state: 'EVALUATING', currentQuestionIndex: 0,
    questionRuns: [{ questionId: question.id, status: 'active', answerTurns: [turn], modelCandidates: [], evaluations: [], followUpDecisions: [], followUpCount: 0, availableUnusedCardFactIds: [], pendingFactIds: [], startedAt: now - 300, elapsedMs: 200 }],
    pendingFacts: [], elapsedMs: 200, currentQuestionElapsedMs: 200, startedAt: now - 300, createdAt: now - 400, updatedAt: now - 100
  }
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [resume, jd], importFeedback: [], sessions: [], projects: [project], simulationPlans: [plan], simulationSessions: [session],
    providers: [{ id: provider.id, name: provider.name, kind: provider.kind, endpoint: provider.endpoint, model: provider.model, enabled: true, temperature: provider.temperature, maxOutputTokens: provider.maxOutputTokens }],
    settings: { activeProviderId: 'deepseek' }
  }), 'utf8')
  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  assert(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), '隔离配置中的 DeepSeek 密钥无法解密')
  const loaded = await page.evaluate(() => window.interviewApi.state.load())
  const loadedSession = loaded.simulationSessions.find((item) => item.id === session.id)
  assert(loadedSession?.state === 'ERROR' && loadedSession.error?.retryState === 'EVALUATING', `启动恢复状态不符合预期：${loadedSession?.state ?? '未找到'}`)
  const retryState = { ...loaded, simulationSessions: loaded.simulationSessions.map((item) => item.id === session.id ? { ...item, state: 'EVALUATING', error: undefined, updatedAt: Date.now() } : item) }
  await page.evaluate((state) => window.interviewApi.state.save(state), retryState)
  const started = Date.now()
  const result = await page.evaluate((input) => window.interviewApi.simulation.evaluate(input), { sessionId: session.id, answerTurnId: turn.id })
  assert(result.candidate.source === 'model' && result.candidate.providerId === 'deepseek', '模拟评价没有走真实 DeepSeek')
  assert(result.candidate.dimensions.length === 3, '真实模型没有返回三项评价维度')
  assert(result.candidate.dimensions.every((item) => item.coverage === 'missing' || answer.includes(item.evidenceQuote)), '真实模型评价包含不在回答中的依据原句')
  process.stdout.write(JSON.stringify({ passed: true, provider: 'DeepSeek', model: provider.model, elapsedMs: Date.now() - started, dimensionCount: result.candidate.dimensions.length, newFactCount: result.candidate.newFacts.length, sourceProfileUnmodified: true }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
