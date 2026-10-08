import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const sourceProfile = process.env.SPARKCUE_UPGRADE_SOURCE?.trim()
  || path.join(process.env.APPDATA || '', 'interview-copilot-mvp')
const testProfile = await mkdtemp(path.join(tmpdir(), 'sparkcue-real-upgrade-'))
const artifactDir = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(projectDir, 'work', 'p0', 'phase-1')
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function digest(value) {
  return value === undefined ? undefined : createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function isSubset(before, after) {
  if (Array.isArray(before)) return Array.isArray(after) && before.length === after.length && before.every((item, index) => isSubset(item, after[index]))
  if (before && typeof before === 'object') {
    return Boolean(after && typeof after === 'object') && Object.entries(before).every(([key, value]) => isSubset(value, after[key]))
  }
  return Object.is(before, after)
}

try {
  await mkdir(artifactDir, { recursive: true })
  await copyFile(path.join(sourceProfile, 'interview-state.json'), path.join(testProfile, 'interview-state.json'))
  await copyFile(path.join(sourceProfile, 'prompt-workspace.json'), path.join(testProfile, 'prompt-workspace.json'))
  const beforeState = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  const beforePrompt = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  beforeState.settings = {
    ...beforeState.settings,
    panelOpacity: 1,
    asr: { ...beforeState.settings?.asr, mode: 'demo', localAutoStart: false }
  }
  await writeFile(path.join(testProfile, 'interview-state.json'), JSON.stringify(beforeState, null, 2), 'utf8')

  const beforeCurrentScheme = beforePrompt.schemes.find((scheme) => scheme.id === beforePrompt.currentSchemeId)
  const beforeCurrentVersion = beforePrompt.versions.find((version) => version.id === beforeCurrentScheme?.activeVersionId)
  const beforeEvidence = {
    settings: digest(beforeState.settings),
    documents: digest(beforeState.documents),
    sessions: digest(beforeState.sessions),
    userProfile: digest(beforeState.userProfile),
    promptCurrentVersion: digest(beforeCurrentVersion),
    counts: {
      documents: beforeState.documents?.length ?? 0,
      sessions: beforeState.sessions?.length ?? 0,
      profileRevisions: beforeState.userProfile?.revisions?.length ?? 0,
      promptSchemes: beforePrompt.schemes?.length ?? 0,
      promptVersions: beforePrompt.versions?.length ?? 0
    }
  }

  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${testProfile}`] : [projectDir],
    cwd: projectDir,
    env: {
      ...process.env,
      APPDATA: testProfile,
      LOCALAPPDATA: testProfile,
      INTERVIEW_COPILOT_USER_DATA: testProfile,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await application.close()
  application = undefined

  const afterState = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  const afterPrompt = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  const afterCurrentScheme = afterPrompt.schemes.find((scheme) => scheme.id === afterPrompt.currentSchemeId)
  const afterCurrentVersion = afterPrompt.versions.find((version) => version.id === afterCurrentScheme?.activeVersionId)
  const afterEvidence = {
    settings: digest(afterState.settings),
    documents: digest(afterState.documents),
    sessions: digest(afterState.sessions),
    userProfile: digest(afterState.userProfile),
    promptCurrentVersion: digest(afterCurrentVersion),
    counts: {
      documents: afterState.documents?.length ?? 0,
      sessions: afterState.sessions?.length ?? 0,
      profileRevisions: afterState.userProfile?.revisions?.length ?? 0,
      promptSchemes: afterPrompt.schemes?.length ?? 0,
      promptVersions: afterPrompt.versions?.length ?? 0
    }
  }

  assert(afterState.schemaVersion === 10, '0.5.5 主状态未迁移到当前 Schema V10')
  assert(isSubset(beforeState.settings, afterState.settings), '真实 0.5.5 数据升级后旧设置值未被完整保留')
  assert(isSubset(beforeState.documents, afterState.documents), '真实 0.5.5 数据升级后旧资料字段未被完整保留')
  assert(isSubset(beforeState.sessions, afterState.sessions), '真实 0.5.5 数据升级后旧会话字段未被完整保留')
  assert(beforeEvidence.promptCurrentVersion === afterEvidence.promptCurrentVersion, '真实 0.5.5 数据升级后 Prompt 当前版本发生变化')
  if (beforeEvidence.userProfile !== undefined) {
    assert(isSubset(beforeState.userProfile, afterState.userProfile), '真实 0.5.5 数据升级后旧画像字段未被完整保留')
  } else {
    assert(afterState.userProfile && Array.isArray(afterState.userProfile.revisions), '旧数据缺少画像时未安全初始化空画像')
  }
  assert(JSON.stringify(beforeEvidence.counts) === JSON.stringify(afterEvidence.counts), '真实 0.5.5 数据升级后对象数量发生变化')
  const evidence = {
    passed: true,
    source: 'local-0.5.5-copy',
    schemaVersion: afterState.schemaVersion,
    preserved: ['settings', 'documents', 'sessions', beforeEvidence.userProfile ? 'userProfile' : 'userProfile-initialized', 'promptCurrentVersion'],
    counts: afterEvidence.counts,
    hashes: Object.fromEntries(Object.entries(afterEvidence).filter(([key]) => key !== 'counts').map(([key, value]) => [key, String(value ?? 'initialized').slice(0, 16)]))
  }
  await writeFile(path.join(artifactDir, 'real-0.5.5-upgrade-evidence.json'), JSON.stringify(evidence, null, 2), 'utf8')
  process.stdout.write(JSON.stringify(evidence, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true })
}
