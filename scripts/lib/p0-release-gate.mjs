// Evidence consistency guard, not a replacement for inspecting real UI/runtime
// evidence against all 14 product completion criteria.
import { WINDOWS_ACCEPTANCE_STEP_IDS } from './windows-acceptance-manifest.mjs'
const verified = (item) => item?.status === 'VERIFIED'
const nonemptyString = (value) => typeof value === 'string' && value.trim().length > 0
const emptyArray = (value) => Array.isArray(value) && value.length === 0
export const P0_LEGACY_055_HASH = 'ed57330f4535407d581a8a2ae57fce2fc583f736c26c3316bb506ab5bdac8589'
export const P0_REQUIREMENT_IDS = Object.freeze([
  ...[['G', 14], ['P0', 9], ['P1', 21], ['P2', 17], ['P3', 26], ['P4', 16],
    ['P5', 18], ['P6', 16], ['P7', 31], ['P8', 24], ['P9', 18], ['P10', 26],
    ['E2E', 31], ['DONE', 14]].flatMap(([prefix, count]) =>
    Array.from({ length: count }, (_, index) => `${prefix}-${String(index + 1).padStart(3, '0')}`))
])
const hashMatches = (left, right) => typeof left === 'string' && /^[a-f0-9]{64}$/iu.test(left)
  && typeof right === 'string' && left.toLowerCase() === right.toLowerCase()

function scenarioComplete(record, profileKind, asarHash) {
  const steps = Array.isArray(record?.steps) ? record.steps : []
  const overrun = steps.find((step) => step?.id === 'E2E-020')
  const baseline = record?.upgradeBaseline
  const upgradePreserved = profileKind !== 'legacy-upgrade-isolated' || (
    baseline?.sourceKind === 'frozen-0.5.5-app-generated-through-ui'
    && hashMatches(baseline.executableSha256, P0_LEGACY_055_HASH)
    && baseline.sourceSchemaVersion === null && baseline.targetSchemaVersion === 10
    && baseline.documentCount >= 2 && baseline.sessionCount >= 1
    && baseline.manualQuestionWithRealModel === true && baseline.asrAcceptance === false
    && emptyArray(baseline.rendererErrors)
    && ['documentHash', 'sessionHash', 'userProfileHash', 'promptVersionHash']
      .every((key) => typeof baseline[key] === 'string' && /^[a-f0-9]{64}$/iu.test(baseline[key]))
    && Array.isArray(baseline.migrationPreserved)
    && ['documents', 'sessions', 'settings', 'userProfile', 'promptCurrentVersion', 'activeModel']
      .every((key) => baseline.migrationPreserved.includes(key)))
  return record?.profileKind === profileKind && record.scenarioComplete === true
    && record.evidenceKind === 'real-ui-final-acceptance' && record.clockMode === 'wall-clock'
    && nonemptyString(record.configuration?.llmProvider) && record.configuration.llmProvider !== 'mock'
    && ['local-funasr', 'cloud-realtime', 'cloud'].includes(record.configuration?.asrMode)
    && hashMatches(record.build?.appAsarSha256, asarHash)
    && record.sourceProfileUnmodified === true && emptyArray(record.rendererErrors)
    && Number.isFinite(Date.parse(record.generatedAt)) && Number.isFinite(Date.parse(record.finishedAt))
    && Date.parse(record.finishedAt) - Date.parse(record.generatedAt) >= 28 * 60_000
    && Number.isFinite(record.overrunWallClockMs) && record.overrunWallClockMs >= 28 * 60_000
    && overrun?.detail?.clockMode === 'wall-clock'
    && overrun.detail.actualOverrunMs === record.overrunWallClockMs
    && overrun.durationMs >= record.overrunWallClockMs && upgradePreserved
    && steps.length === 31 && new Set(steps.map((step) => step?.id)).size === 31
    && Array.from({ length: 31 }, (_, index) => `E2E-${String(index + 1).padStart(3, '0')}`)
      .every((id) => steps.some((step) => step?.id === id && verified(step)))
}

function latencyComplete(record, local = false) {
  const samples = Array.isArray(record?.samples) ? record.samples : []
  const values = samples.map((item) => item?.first_partial_after_voice_seconds)
  const completeSamples = samples.length >= 10 && samples.every((item) =>
    item?.completion_acknowledged === true && nonemptyString(item.final_text)
    && Number.isFinite(item.first_partial_after_voice_seconds) && item.first_partial_after_voice_seconds >= 0
    && Number.isFinite(item.final_lag_seconds)
    && (!local || (item.pacing === 'absolute-frame-end-deadline'
      && Number.isInteger(item.audio_frames) && item.audio_frames > 0)))
  const rawP95 = completeSamples ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1] : null
  return completeSamples && record?.measurement_complete === true && Number.isInteger(record.runs) && record.runs >= 10
    && samples.length === record.runs
    && samples.every((item, index) => item.run === index + 1)
    && record.missing_first_partial_runs === 0 && record.first_partial_measured_runs === record.runs
    && typeof record.first_partial_after_voice_p95_seconds === 'number'
    && Number.isFinite(record.first_partial_after_voice_p95_seconds)
    && record.first_partial_after_voice_p95_seconds >= 0
    && record.first_partial_after_voice_p95_seconds <= 1
    && rawP95 === record.first_partial_after_voice_p95_seconds
}

function completeTimings(item) {
  const timing = item?.stageTimings
  const keys = ['audioStartedAt', 'asrPartialAt', 'asrStableAt', 'questionFinalizedAt', 'contextReadyAt', 'promptAssembledAt', 'llmRequestAt', 'firstTokenAt', 'fullResponseAt']
  const pairs = [['audioStartedAt', 'asrPartialAt'], ['asrPartialAt', 'asrStableAt'],
    ['asrPartialAt', 'questionFinalizedAt'], ['audioStartedAt', 'contextReadyAt'],
    ['questionFinalizedAt', 'promptAssembledAt'], ['contextReadyAt', 'promptAssembledAt'],
    ['promptAssembledAt', 'llmRequestAt'], ['llmRequestAt', 'firstTokenAt'], ['firstTokenAt', 'fullResponseAt']]
  return keys.every((key) => Number.isFinite(timing?.[key]) && timing[key] > 0)
    && pairs.every(([earlier, later]) => timing[earlier] <= timing[later])
    && (timing.contextReadyAt <= timing.questionFinalizedAt || nonemptyString(item.contextPreparationIssue))
}

export function evaluateP0ReleaseEvidence(input = {}) {
  input ??= {}
  const guards = []
  const add = (id, passed, reason) => guards.push({ id, passed: Boolean(passed), reason })
  const rows = Array.isArray(input.matrix?.requirements) ? input.matrix.requirements : []
  add('requirements', rows.length === 281 && input.matrix?.requirementCount === 281
    && new Set(rows.map((row) => row?.requirement_id)).size === 281
    && P0_REQUIREMENT_IDS.every((id) => rows.some((row) => row?.requirement_id === id && row.final_status === 'VERIFIED')), '281项固定需求须逐项验证，不能以总体测试通过替代。')
  const windows = input.windowsAudit
  const windowsResults = Array.isArray(windows?.results) ? windows.results : []
  add('windows', windows?.releaseAccepted === true && windows.testBuildOnly === false
    && windows.automationPassed === true && windowsResults.length === WINDOWS_ACCEPTANCE_STEP_IDS.length
    && windowsResults.every((item) => nonemptyString(item?.id))
    && new Set(windowsResults.map((item) => item.id)).size === WINDOWS_ACCEPTANCE_STEP_IDS.length
    && WINDOWS_ACCEPTANCE_STEP_IDS.every((id) => windowsResults.some((item) => item.id === id))
    && windowsResults.every((item) => item.passed === true && item.exitCode === 0), '完整Windows回归须通过且不能是未签名测试构建。')
  const artifact = input.artifact
  add('artifact', artifact?.passed === true && artifact.testBuildOnly === false
    && artifact.verificationExitCode === 0
    && artifact.signatureStatus === 'Valid' && nonemptyString(artifact.signerThumbprint)
    && artifact.versionMatches === true && artifact.iconExtracted === true
    && hashMatches(artifact.sha256, input.currentPortableHash), '当前EXE的签名、版本、图标和实测哈希必须有效。')
  for (const [key, profileKind] of [['fresh', 'fresh-isolated'], ['upgrade', 'legacy-upgrade-isolated']]) {
    add(`scenario-${key}`, scenarioComplete(input[key], profileKind, input.currentAsarHash), '须在当前构建走完31步真实UI路径；Mock、虚拟时钟或旧构建不通过。')
  }
  for (const [build, evidence] of [['source', input.sourceProviders], ['win-unpacked', input.packagedProviders]]) {
    const checks = Array.isArray(evidence?.checks) ? evidence.checks : []
    add(`providers-${build}`, ['deepseek-stream', 'deepseek-capabilities', 'deepseek-simulation', 'deepseek-formal', 'provider-errors', 'openai-stream', 'qwen-stream']
      .every((id) => checks.filter((item) => item?.id === id).length === 1
        && checks.some((item) => item?.id === id && verified(item) && item.exitCode === 0
          && item.result?.passed === true && (item.result.sourceProfileUnmodified === true || item.result.userProfileUnmodified === true))), '两套构建均须有真实提供商及原用户目录不变的证据。')
  }
  add('local-asr-p95', latencyComplete(input.localLatency, true), '本地ASR须有至少十次完整原始测量，汇总与样本P95一致且≤1秒；不扣减开销或舍入。')
  add('cloud-asr-p95', latencyComplete(input.cloudLatency) && input.cloudLatency?.providerKind !== 'mock'
    && nonemptyString(input.cloudLatency?.providerKind)
    && !['local-funasr', 'local', 'cpu'].includes(input.cloudLatency?.providerKind), '云ASR须由真实提供商返回完整原始测量，不使用本地或Mock结果代替。')
  const soak = input.soak
  const iterations = Array.isArray(soak?.iterations) ? soak.iterations : []
  add('real-60m', soak?.passed === true && soak.sixtyMinuteSoakCompleted === true
    && soak.elapsedMs >= 3_600_000 && soak.executionKind === 'real-audio-model-60m-soak'
    && soak.sourceProfileUnmodified === true && soak.manualQuestionSubmitted === false
    && hashMatches(soak.appAsarSha256, input.currentAsarHash)
    && emptyArray(soak.errors) && emptyArray(soak.rendererErrors)
    && iterations.length === 12 && soak.savedAnswerCount === 12 && new Set(iterations.map((item) => item?.requestId)).size === 12
    && iterations.every((item, index) => nonemptyString(item?.requestId) && item.round === index + 1
      && item.finalQuestionMatches === true
      && emptyArray(item.missingStages) && emptyArray(item.orderingIssues)
      && completeTimings(item)), '当前构建须完成真实ASR/模型一小时及逐轮完整且顺序正确的Trace，短程自检不通过。')
  return { releaseEligible: guards.every((guard) => guard.passed), guards,
    failedGuards: guards.filter((guard) => !guard.passed).map((guard) => guard.id),
    notice: '此校验只验证证据一致性，不替代对14项完成条件和真实业务效果的逐项人工审计。' }
}
