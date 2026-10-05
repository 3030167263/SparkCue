// One source for the runner and the release guard. Counts alone do not prove
// that every required source/unpacked business path was actually checked.
export const WINDOWS_SOURCE_E2E_SCRIPTS = Object.freeze([
  ['native-compact', 'e2e-native-compact.mjs'],
  ['data', 'e2e-data-reliability.mjs'],
  ['upgrade', 'e2e-upgrade-0.5.5.mjs'],
  ['prompt-schemes', 'e2e-prompt-schemes.mjs'],
  ['prompt-versions', 'e2e-prompt-versions.mjs'],
  ['projects', 'e2e-p0-projects.mjs'],
  ['capability-cards', 'e2e-p0-capability-cards.mjs'],
  ['job-matrix', 'e2e-p0-job-matrix.mjs'],
  ['preparation-tasks', 'e2e-p0-preparation-tasks.mjs'],
  ['directed-practice', 'e2e-p0-directed-practice.mjs'],
  ['practice-history-direction', 'e2e-p0-directed-practice.mjs', ['--history-direction']],
  ['practice-voice-flush', 'e2e-p0-directed-practice.mjs', ['--voice-flush']],
  ['practice-voice-timeout', 'e2e-p0-directed-practice.mjs', ['--voice-timeout']],
  ['simulation-plan', 'e2e-p0-simulation-plan.mjs'],
  ['simulation-runtime', 'e2e-p0-simulation-runtime.mjs'],
  ['simulation-voice-flush', 'e2e-p0-simulation-runtime.mjs', ['--voice-flush']],
  ['simulation-voice-timeout', 'e2e-p0-simulation-runtime.mjs', ['--voice-timeout']],
  ['generation-interruption', 'e2e-p0-generation-interruption.mjs'],
  ['live-hot-controls', 'e2e-p0-generation-interruption.mjs', ['--hot-controls']],
  ['review-loop', 'e2e-p0-review-loop.mjs'],
  ['integrated-01-30', 'e2e-p0-integrated-01-30.mjs'],
  ['integrated-upgrade-01-30', 'e2e-p0-integrated-01-30.mjs']
].map(([id, script, flags = []]) => Object.freeze([id, script, Object.freeze(flags)])))

export const WINDOWS_ACCEPTANCE_STEP_IDS = Object.freeze([
  'typecheck', 'unit', 'ocr', 'package', 'source-e2e',
  ...WINDOWS_SOURCE_E2E_SCRIPTS.map(([id]) => `source-${id}`),
  'unpacked-e2e',
  ...WINDOWS_SOURCE_E2E_SCRIPTS.map(([id]) => `unpacked-${id}`),
  'portable-startup', 'artifact-verification', 'diff-check'
])
