import { describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { GenerateAnswerRequest, ProviderProfile, StreamChunk } from '../src/shared/types'
import { createDefaultState } from '../src/shared/defaults'

const providers: ProviderProfile[] = [
  {
    id: 'mock-a', name: 'Mock A', kind: 'mock', endpoint: '', model: 'mock-a',
    enabled: true, temperature: 0.2, maxOutputTokens: 500
  },
  {
    id: 'mock-b', name: 'Mock B', kind: 'mock', endpoint: '', model: 'mock-b',
    enabled: true, temperature: 0.2, maxOutputTokens: 500
  },
  {
    id: 'missing-key', name: 'Missing Key', kind: 'openai-compatible',
    endpoint: 'https://example.invalid/chat', model: 'missing-key',
    enabled: true, temperature: 0.2, maxOutputTokens: 500
  }
]

vi.mock('../src/main/services/storage', () => ({
  loadState: async () => ({ ...createDefaultState(), providers }),
  getSecret: async () => ''
}))

vi.mock('../src/main/services/promptStorage', async () => {
  const { createDefaultState } = await import('../src/shared/defaults')
  const { createPromptWorkspaceFromState } = await import('../src/shared/promptWorkspace')
  return { loadPromptWorkspace: async () => createPromptWorkspaceFromState(createDefaultState(), 100) }
})

import { generateAnswer } from '../src/main/services/llm'

const request = (requestId: string, providerId: string, withEvidence = false): GenerateAnswerRequest => ({
  requestId,
  providerId,
  stage: 'final',
  question: 'Tell me about a project challenge.',
  role: 'Product Manager',
  answerLength: 'brief',
  groundingLevel: 4,
  transcriptContext: '',
  evidence: withEvidence
    ? [{ documentId: 'resume', documentName: '简历.pdf', documentType: 'resume', quote: '负责实时语音项目。', score: 0.9 }]
    : [],
  customInstructions: '',
  language: 'en',
  framework: 'star'
})

describe('multi-model generation', () => {
  it('streams two model requests concurrently and isolates a third provider failure', async () => {
    const chunks: StreamChunk[] = []
    const window = {
      isDestroyed: () => false,
      webContents: { send: (_channel: string, chunk: StreamChunk) => chunks.push(chunk) }
    } as unknown as BrowserWindow

    await Promise.all([
      generateAnswer(window, request('a', 'mock-a', true)),
      generateAnswer(window, request('b', 'mock-b')),
      generateAnswer(window, request('failed', 'missing-key'))
    ])

    for (const requestId of ['a', 'b']) {
      expect(chunks.filter((chunk) => chunk.requestId === requestId && chunk.text).length).toBeGreaterThan(3)
      expect(chunks.some((chunk) => chunk.requestId === requestId && chunk.done && !chunk.error)).toBe(true)
      expect(chunks.find((chunk) => chunk.requestId === requestId && chunk.done)?.promptTrace?.versionSource).toBe('published')
    }
    expect(chunks.filter((chunk) => chunk.requestId === 'a').map((chunk) => chunk.text).join('')).toContain('[资料1]')
    expect(chunks.some((chunk) => chunk.requestId === 'failed' && chunk.done && chunk.error?.includes('API Key'))).toBe(true)
  }, 10_000)
})
