import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getSecret: vi.fn() }))
vi.mock('../src/main/services/storage', () => ({ getSecret: mocks.getSecret }))

import { transcribeCloud } from '../src/main/services/asr'

describe('cloud ASR multipart adapter', () => {
  beforeEach(() => {
    mocks.getSecret.mockReset()
    vi.restoreAllMocks()
  })

  it('sends audio, model, language, and the selected provider key', async () => {
    mocks.getSecret.mockResolvedValue('groq-test-key')
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: 'Hello interviewer', language: 'en', language_probability: 0.94 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await transcribeCloud({
      providerId: 'asr-groq',
      endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions',
      model: 'whisper-large-v3-turbo',
      mimeType: 'audio/webm;codecs=opus',
      data: new Uint8Array([1, 2, 3]).buffer,
      languageMode: 'en'
    })

    expect(mocks.getSecret).toHaveBeenCalledWith('asr-groq')
    expect(fetchMock).toHaveBeenCalledOnce()
    const [endpoint, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(endpoint).toBe('https://api.groq.com/openai/v1/audio/transcriptions')
    expect(options.method).toBe('POST')
    expect(options.headers).toEqual({ Authorization: 'Bearer groq-test-key' })
    const form = options.body as FormData
    expect(form.get('model')).toBe('whisper-large-v3-turbo')
    expect(form.get('language')).toBe('en')
    expect(form.get('file')).toBeInstanceOf(Blob)
    expect(result).toEqual({ text: 'Hello interviewer', language: 'en', languageConfidence: 0.94 })
  })

  it('does not send audio when the selected ASR key is missing', async () => {
    mocks.getSecret.mockResolvedValue('')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(transcribeCloud({
      providerId: 'asr-siliconflow',
      endpoint: 'https://api.siliconflow.cn/v1/audio/transcriptions',
      model: 'FunAudioLLM/SenseVoiceSmall',
      mimeType: 'audio/webm',
      data: new ArrayBuffer(8),
      languageMode: 'auto'
    })).rejects.toThrow('API Key')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
