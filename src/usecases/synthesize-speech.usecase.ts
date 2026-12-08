import {
  getOpenRouterApiKey,
  getOpenRouterBaseUrl,
  getOpenRouterHeaders,
  getOpenRouterTtsModel,
  getOpenRouterTtsVoice,
  isOpenRouterApiKeyConfigured,
} from '@/lib/openrouter'
import { formatAIErrorMessage, isAIRateLimitError } from '@/lib/rag'

const MAX_SPEECH_TEXT_LENGTH = 4000
const EVALUATION_DONE_TOKEN = '[AVALIACAO_CONCLUIDA]'

export class SynthesizeSpeechError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message)
    this.name = 'SynthesizeSpeechError'
  }
}

export type SynthesizeSpeechInput = {
  text: string
  responseFormat?: 'mp3' | 'wav' | 'pcm'
  voice?: string
}

export type SynthesizeSpeechResult = {
  audioBuffer: Buffer
  contentType: string
  model: string
}

function contentTypeForFormat(format: 'mp3' | 'wav' | 'pcm'): string {
  switch (format) {
    case 'wav':
      return 'audio/wav'
    case 'pcm':
      return 'audio/pcm'
    case 'mp3':
    default:
      return 'audio/mpeg'
  }
}

export function sanitizeTextForSpeech(text: string): string {
  return text
    .replaceAll(EVALUATION_DONE_TOKEN, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export class SynthesizeSpeechUseCase {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async execute(input: SynthesizeSpeechInput): Promise<SynthesizeSpeechResult> {
    const cleanedText = sanitizeTextForSpeech(input.text ?? '')
    if (!cleanedText) {
      throw new SynthesizeSpeechError('Texto obrigatorio para gerar audio.', 400)
    }

    if (cleanedText.length > MAX_SPEECH_TEXT_LENGTH) {
      throw new SynthesizeSpeechError(
        `O texto excede o limite maximo de ${MAX_SPEECH_TEXT_LENGTH} caracteres para sintese de voz.`,
        400,
      )
    }

    if (!isOpenRouterApiKeyConfigured()) {
      throw new SynthesizeSpeechError(
        'Configure OPENROUTER_API_KEY no .env.local para usar a avaliacao oral.',
        400,
      )
    }

    const apiKey = getOpenRouterApiKey()!
    const model = getOpenRouterTtsModel()
    const responseFormat = input.responseFormat ?? 'mp3'
    const voice = input.voice?.trim() || getOpenRouterTtsVoice()

    const payload: Record<string, unknown> = {
      model,
      input: cleanedText,
      response_format: responseFormat,
    }

    if (voice) {
      payload.voice = voice
    }

    let response: Response
    try {
      response = await this.fetchImpl(`${getOpenRouterBaseUrl()}/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...getOpenRouterHeaders(),
        },
        body: JSON.stringify(payload),
      })
    } catch (error) {
      throw new SynthesizeSpeechError(
        `Falha de rede ao gerar audio da pergunta: ${formatAIErrorMessage(error)}`,
        502,
      )
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '')
      const wrappedError = new Error(
        `StatusCode: ${response.status}\n${errorText || response.statusText}`,
      )
      const isRateLimited = response.status === 429 || isAIRateLimitError(wrappedError)
      const message = isRateLimited
        ? formatAIErrorMessage(wrappedError)
        : `Falha ao sintetizar audio no OpenRouter (${response.status}): ${errorText || response.statusText}`

      throw new SynthesizeSpeechError(
        message,
        isRateLimited ? 429 : response.status >= 400 && response.status < 500 ? response.status : 502,
      )
    }

    const headerContentType = response.headers.get('content-type')?.toLowerCase() ?? ''

    if (headerContentType.includes('application/json')) {
      const data = (await response.json().catch(() => null)) as
        | { audio?: string; audio_base64?: string; data?: string }
        | null
      const base64Audio = data?.audio ?? data?.audio_base64 ?? data?.data

      if (!base64Audio || typeof base64Audio !== 'string') {
        throw new SynthesizeSpeechError(
          'O modelo de voz retornou JSON sem dados de audio validos.',
          502,
        )
      }

      const audioBuffer = Buffer.from(base64Audio, 'base64')
      if (audioBuffer.length === 0) {
        throw new SynthesizeSpeechError('O audio sintetizado veio vazio.', 502)
      }

      return {
        audioBuffer,
        contentType: contentTypeForFormat(responseFormat),
        model,
      }
    }

    const audioBuffer = Buffer.from(await response.arrayBuffer())
    if (audioBuffer.length === 0) {
      throw new SynthesizeSpeechError('O audio sintetizado veio vazio.', 502)
    }

    const contentType =
      headerContentType && !headerContentType.includes('application/octet-stream')
        ? headerContentType.split(';')[0].trim()
        : contentTypeForFormat(responseFormat)

    return {
      audioBuffer,
      contentType,
      model,
    }
  }
}
