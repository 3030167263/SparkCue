import assert from 'node:assert/strict'
import { evaluateP0ReleaseEvidence, P0_REQUIREMENT_IDS } from './lib/p0-release-gate.mjs'

// These are controlled validator inputs, never real final-acceptance evidence.
const hash = 'a'.repeat(64)
const keys = ['audioStartedAt', 'asrPartialAt', 'asrStableAt', 'questionFinalizedAt', 'contextReadyAt', 'promptAssembledAt', 'llmRequestAt', 'firstTokenAt', 'fullResponseAt']
function fixture() {
  const scenario = (profileKind) => ({ profileKind, scenarioComplete: true, evidenceKind: 'real-ui-final-acceptance', clockMode: 'wall-clock', configuration: { llmProvider: 'deepseek', asrMode: 'local-funasr' }, build: { appAsarSha256: hash }, steps: Array.from({ length: 31 }, (_, i) => ({ id: `E2E-${String(i + 1).padStart(3, '0')}`, status: 'VERIFIED' })) })
  const providers = () => ({ checks: ['deepseek-stream', 'deepseek-capabilities', 'deepseek-simulation', 'deepseek-formal', 'provider-errors', 'openai-stream', 'qwen-stream'].map((id) => ({ id, status: 'VERIFIED', exitCode: 0, result: { passed: true, sourceProfileUnmodified: true } })) })
  const latency = { measurement_complete: true, runs: 10, missing_first_partial_runs: 0, first_partial_measured_runs: 10, first_partial_after_voice_p95_seconds: .99,
    samples: Array.from({ length: 10 }, (_, i) => ({ run: i + 1, completion_acknowledged: true, final_text: 'controlled fixture text',
      first_partial_after_voice_seconds: .99, final_lag_seconds: .3, pacing: 'absolute-frame-end-deadline', audio_frames: 307 })) }
  return {
    matrix: { requirementCount: 281, requirements: P0_REQUIREMENT_IDS.map((id) => ({ requirement_id: id, final_status: 'VERIFIED' })) },
    windowsAudit: { releaseAccepted: true, testBuildOnly: false, automationPassed: true, results: Array.from({ length: 49 }, (_, i) => ({ id: `controlled-${i}`, passed: true, exitCode: 0 })) },
    artifact: { passed: true, testBuildOnly: false, verificationExitCode: 0, signatureStatus: 'Valid', signerThumbprint: 'controlled-unit-fixture', versionMatches: true, iconExtracted: true, sha256: hash }, currentPortableHash: hash, currentAsarHash: hash,
    fresh: scenario('fresh-isolated'), upgrade: scenario('legacy-upgrade-isolated'), sourceProviders: providers(), packagedProviders: providers(), localLatency: structuredClone(latency), cloudLatency: { ...structuredClone(latency), providerKind: 'actual-provider-controlled-fixture' },
    soak: { passed: true, sixtyMinuteSoakCompleted: true, elapsedMs: 3_600_001, executionKind: 'real-audio-model-60m-soak', sourceProfileUnmodified: true, manualQuestionSubmitted: false, appAsarSha256: hash, errors: [], rendererErrors: [], savedAnswerCount: 12,
      iterations: Array.from({ length: 12 }, (_, i) => ({ round: i + 1, requestId: `controlled-${i}`, finalQuestionMatches: true, missingStages: [], orderingIssues: [], contextPreparationIssue: 'controlled delayed preselection', stageTimings: Object.fromEntries(keys.map((key, j) => [key, 100 + j])) })) }
  }
}
let checked = 0
function rejects(id, change) { const data = fixture(); change(data); const result = evaluateP0ReleaseEvidence(data); assert.equal(result.releaseEligible, false); assert.ok(result.failedGuards.includes(id)); checked += 1 }
assert.equal(evaluateP0ReleaseEvidence(fixture()).releaseEligible, true); checked += 1
assert.equal(evaluateP0ReleaseEvidence({}).releaseEligible, false); checked += 1
rejects('requirements', (data) => { data.matrix.requirements[0].final_status = 'PARTIAL' })
rejects('requirements', (data) => { data.matrix.requirements[0].requirement_id = data.matrix.requirements[1].requirement_id })
rejects('windows', (data) => { data.windowsAudit.testBuildOnly = true })
rejects('artifact', (data) => { data.artifact.signatureStatus = 'NotSigned' })
rejects('artifact', (data) => { data.currentPortableHash = 'b'.repeat(64) })
rejects('scenario-fresh', (data) => { data.fresh.configuration.llmProvider = 'mock' })
rejects('scenario-fresh', (data) => { data.fresh.clockMode = 'virtual-clock' })
rejects('scenario-upgrade', (data) => { data.upgrade.steps.pop() })
rejects('scenario-upgrade', (data) => { data.upgrade.build.appAsarSha256 = 'b'.repeat(64) })
rejects('providers-source', (data) => { data.sourceProviders.checks.at(-1).status = 'BLOCKED_OR_FAILED' })
rejects('providers-win-unpacked', (data) => { data.packagedProviders.checks[0].result.sourceProfileUnmodified = false })
rejects('local-asr-p95', (data) => { data.localLatency.first_partial_after_voice_p95_seconds = 1.060 })
rejects('local-asr-p95', (data) => { data.localLatency.missing_first_partial_runs = 1 })
rejects('cloud-asr-p95', (data) => { data.cloudLatency.providerKind = 'mock' })
rejects('real-60m', (data) => { data.soak.elapsedMs = 30_108; data.soak.sixtyMinuteSoakCompleted = false })
rejects('real-60m', (data) => { delete data.soak.iterations[0].stageTimings.asrStableAt })
rejects('real-60m', (data) => { data.soak.iterations[1].requestId = data.soak.iterations[0].requestId })
rejects('real-60m', (data) => { data.soak.appAsarSha256 = 'b'.repeat(64) })
rejects('requirements', (data) => { data.matrix.requirements[0].requirement_id = 'unrelated-id' })
rejects('windows', (data) => { data.windowsAudit.results = { length: 49 } })
rejects('artifact', (data) => { data.artifact.signerThumbprint = {} })
rejects('artifact', (data) => { data.artifact.verificationExitCode = 1 })
rejects('scenario-fresh', (data) => { data.fresh.configuration.llmProvider = {} })
rejects('scenario-fresh', (data) => { data.fresh.steps[0] = null })
rejects('providers-source', (data) => { data.sourceProviders.checks[0] = null })
rejects('local-asr-p95', (data) => { data.localLatency.samples.pop() })
rejects('local-asr-p95', (data) => { data.localLatency.samples[9].first_partial_after_voice_seconds = 1.06 })
rejects('local-asr-p95', (data) => { data.localLatency.samples[9].first_partial_after_voice_seconds = 1.0001; data.localLatency.first_partial_after_voice_p95_seconds = 1 })
rejects('local-asr-p95', (data) => { data.localLatency.samples[0].completion_acknowledged = false })
rejects('local-asr-p95', (data) => { data.localLatency.samples[0].pacing = 'legacy-relative-sleep' })
rejects('local-asr-p95', (data) => { data.localLatency.samples[0].run = 2 })
rejects('cloud-asr-p95', (data) => { data.cloudLatency.providerKind = ' ' })
rejects('cloud-asr-p95', (data) => { data.cloudLatency.providerKind = 'local-funasr' })
rejects('real-60m', (data) => { data.soak.iterations[0].stageTimings.firstTokenAt = 1 })
rejects('real-60m', (data) => { data.soak.iterations[0].contextPreparationIssue = null })
rejects('real-60m', (data) => { data.soak.errors = { length: 0 } })
rejects('real-60m', (data) => { data.soak.iterations[0].round = 2 })
rejects('real-60m', (data) => { data.soak.iterations[0].requestId = '' })
assert.equal(evaluateP0ReleaseEvidence(null).releaseEligible, false); checked += 1
console.log(JSON.stringify({ passed: true, controlledValidatorTests: checked, realProductAcceptance: false }))
