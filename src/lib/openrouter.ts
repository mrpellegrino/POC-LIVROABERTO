export const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
export const DEFAULT_OPENROUTER_TTS_MODEL = 'fish-audio/s3-pro:free'
export const DEFAULT_OPENROUTER_STT_MODEL = 'fish-audio/transcribe-2-pro:free'

export function cleanEnvValue(value: string | undefined): string | undefined {
  const normalized = value?.trim()
  return normalized ? normalized : undefined
}

export function getOpenRouterApiKey(): string | undefined {
  return cleanEnvValue(process.env.OPENROUTER_API_KEY)
}

export function getOpenRouterBaseUrl(): string {
  return (cleanEnvValue(process.env.OPENROUTER_BASE_URL) ?? DEFAULT_OPENROUTER_BASE_URL).replace(
    /\/+$/,
    '',
  )
}

export function getOpenRouterHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  const referer = cleanEnvValue(process.env.OPENROUTER_HTTP_REFERER)
  const title = cleanEnvValue(process.env.OPENROUTER_APP_NAME)

  if (referer && !referer.includes('<')) {
    headers['HTTP-Referer'] = referer
  }

  if (title && !title.includes('<')) {
    headers['X-OpenRouter-Title'] = title
  }

  return headers
}

export function isOpenRouterApiKeyConfigured(): boolean {
  const normalized = getOpenRouterApiKey() ?? ''
  return Boolean(normalized && !normalized.includes('<openrouter-api-key>'))
}

export function getOpenRouterTtsModel(): string {
  return cleanEnvValue(process.env.OPENROUTER_TTS_MODEL) ?? DEFAULT_OPENROUTER_TTS_MODEL
}

export function getOpenRouterTtsVoice(): string | undefined {
  return cleanEnvValue(process.env.OPENROUTER_TTS_VOICE)
}

export function getOpenRouterSttModel(): string {
  return cleanEnvValue(process.env.OPENROUTER_STT_MODEL) ?? DEFAULT_OPENROUTER_STT_MODEL
}
