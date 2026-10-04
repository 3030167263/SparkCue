import { getSecret } from './storage'
import { cloudAsrLanguage } from '../../shared/languageMode'
import type { AnswerLanguage, LanguageMode } from '../../shared/types'
import { providerErrorMessage } from '../../shared/providerPrivacy'

export async function transcribeCloud(input: {
  providerId: string
  endpoint: string
  model: string
  mimeType: string
  data: ArrayBuffer
  languageMode: LanguageMode
}): Promise<{ text: string; language?: AnswerLanguage; languageConfidence?: number }> {
  const apiKey = await getSecret(input.providerId)
  if (!apiKey) throw new Error('请先配置云端语音识别所需的 API Key')
  const form = new FormData()
  const extension = input.mimeType.includes('webm') ? 'webm' : input.mimeType.includes('ogg') ? 'ogg' : 'wav'
  form.append('file', new Blob([input.data], { type: input.mimeType }), `chunk.${extension}`)
  form.append('model', input.model)
  const language = cloudAsrLanguage(input.languageMode)
  if (language) form.append('language', language)
  try {
    const response = await fetch(input.endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form
    })
    if (!response.ok) throw new Error(`云端转写失败：${response.status} ${await response.text()}`)
    const payload = await response.json() as {
      text?: string
      language?: string
      language_probability?: number
      languageConfidence?: number
    }
    const detectedLanguage = payload.language?.toLowerCase().startsWith('en')
      ? 'en'
      : payload.language?.toLowerCase().startsWith('zh')
        ? 'zh'
        : undefined
    const languageConfidence = payload.language_probability ?? payload.languageConfidence
    return {
      text: payload.text?.trim() ?? '',
      ...(detectedLanguage ? { language: detectedLanguage as AnswerLanguage } : {}),
      ...(typeof languageConfidence === 'number'
        ? { languageConfidence: Math.min(1, Math.max(0, languageConfidence)) }
        : {})
    }
  } catch (error) {
    throw new Error(providerErrorMessage(error, { apiKey, endpoint: input.endpoint }, '云端转写失败'))
  }
}
