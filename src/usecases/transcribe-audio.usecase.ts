import {
  getOpenRouterApiKey,
  getOpenRouterBaseUrl,
  getOpenRouterHeaders,
  getOpenRouterSttModel,
  isOpenRouterApiKeyConfigured,
} from '@/lib/openrouter'
import { formatAIErrorMessage, isAIRateLimitError } from '@/lib/rag'

const MAX_AUDIO_FILE_BYTES = 25 * 1024 * 1024 // 25 MB

export class TranscribeAudioError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message)
    this.name = 'TranscribeAudioError'
  }
}

export type TranscribeAudioInput = {
  audioBuffer: Buffer
  mimeType?: string
  filename?: string
  language?: string
}

export type TranscribeAudioResult = {
  text: string
  model: string
}

type NormalizedAudioMeta = {
  format: string
  extension: string
  contentType: string
}

export function normalizeAudioFormat(mimeType?: string, filename?: string): NormalizedAudioMeta {
  const normalizedMime = (mimeType ?? '').toLowerCase().split(';')[0].trim()
  const extFromFilename = filename?.split('.').pop()?.toLowerCase().trim() ?? ''

  if (normalizedMime.includes('webm') || extFromFilename === 'webm') {
    return { format: 'webm', extension: 'webm', contentType: 'audio/webm' }
  }
  if (normalizedMime.includes('ogg') || normalizedMime.includes('opus') || extFromFilename === 'ogg') {
    return { format: 'ogg', extension: 'ogg', contentType: 'audio/ogg' }
  }
  if (
    normalizedMime.includes('mp4') ||
    normalizedMime.includes('m4a') ||
    extFromFilename === 'm4a' ||
    extFromFilename === 'mp4'
  ) {
    return { format: 'm4a', extension: 'm4a', contentType: 'audio/mp4' }
  }
  if (normalizedMime.includes('wav') || extFromFilename === 'wav') {
    return { format: 'wav', extension: 'wav', contentType: 'audio/wav' }
  }
  if (normalizedMime.includes('mpeg') || normalizedMime.includes('mp3') || extFromFilename === 'mp3') {
    return { format: 'mp3', extension: 'mp3', contentType: 'audio/mpeg' }
  }
  if (normalizedMime.includes('flac') || extFromFilename === 'flac') {
    return { format: 'flac', extension: 'flac', contentType: 'audio/flac' }
  }

  return { format: 'webm', extension: 'webm', contentType: 'audio/webm' }
}

function shouldFallbackToJsonPayload(status: number, errorBody: string): boolean {
  if (status !== 400 && status !== 415 && status !== 422) return false
  const lower = errorBody.toLowerCase()
  return (
    lower.includes('input_audio') ||
    lower.includes('application/json') ||
    lower.includes('multipart') ||
    lower.includes('content-type') ||
    lower.includes('unsupported media type')
  )
}

async function parseTranscriptionResponse(response: Response): Promise<string> {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (contentType.includes('application/json')) {
    const data = (await response.json().catch(() => null)) as
      | { text?: string; transcript?: string; result?: { text?: string } }
      | null
    const text = data?.text ?? data?.transcript ?? data?.result?.text ?? ''
    return typeof text === 'string' ? text.trim() : ''
  }

  return (await response.text()).trim()
}

export class TranscribeAudioUseCase {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async execute(input: TranscribeAudioInput): Promise<TranscribeAudioResult> {
    if (!input.audioBuffer || input.audioBuffer.length === 0) {
      throw new TranscribeAudioError('Nenhum audio recebido para transcricao.', 400)
    }

    if (input.audioBuffer.length > MAX_AUDIO_FILE_BYTES) {
      throw new TranscribeAudioError('O audio enviado excede o tamanho maximo de 25MB.', 413)
    }

    if (!isOpenRouterApiKeyConfigured()) {
      throw new TranscribeAudioError(
        'Configure OPENROUTER_API_KEY no .env.local para usar a avaliacao oral.',
        400,
      )
    }

    const apiKey = getOpenRouterApiKey()!
    const model = getOpenRouterSttModel()
    const language = input.language?.trim() || 'pt'
    const audioMeta = normalizeAudioFormat(input.mimeType, input.filename)
    const endpoint = `${getOpenRouterBaseUrl()}/audio/transcriptions`
    const baseHeaders = {
      Authorization: `Bearer ${apiKey}`,
      ...getOpenRouterHeaders(),
    }

    const formData = new FormData()
    formData.append('model', model)
    formData.append(
      'file',
      new Blob([new Uint8Array(input.audioBuffer)], { type: audioMeta.contentType }),
      `resposta.${audioMeta.extension}`,
    )
    formData.append('language', language)
    formData.append('response_format', 'json')

    let response: Response
    try {
      response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: baseHeaders,
        body: formData,
      })
    } catch (error) {
      throw new TranscribeAudioError(
        `Falha de rede ao transcrever audio: ${formatAIErrorMessage(error)}`,
        502,
      )
    }

    if (!response.ok) {
      const firstErrorText = await response.text().catch(() => '')

      if (shouldFallbackToJsonPayload(response.status, firstErrorText)) {
        try {
          response = await this.fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              ...baseHeaders,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              input_audio: {
                data: input.audioBuffer.toString('base64'),
                format: audioMeta.format,
              },
              language,
              response_format: 'json',
            }),
          })
        } catch (error) {
          throw new TranscribeAudioError(
            `Falha de rede ao transcrever audio: ${formatAIErrorMessage(error)}`,
            502,
          )
        }
      } else {
        this.throwHttpError(response.status, firstErrorText, response.statusText)
      }
    }

    if (!response.ok) {
      const fallbackErrorText = await response.text().catch(() => '')
      this.throwHttpError(response.status, fallbackErrorText, response.statusText)
    }

    const text = await parseTranscriptionResponse(response)
    return { text, model }
  }

  private throwHttpError(status: number, bodyText: string, statusText: string): never {
    const wrappedError = new Error(`StatusCode: ${status}\n${bodyText || statusText}`)
    const isRateLimited = status === 429 || isAIRateLimitError(wrappedError)
    const message = isRateLimited
      ? formatAIErrorMessage(wrappedError)
      : `Falha ao transcrever audio no OpenRouter (${status}): ${bodyText || statusText}`

    throw new TranscribeAudioError(
      message,
      isRateLimited ? 429 : status >= 400 && status < 500 ? status : 502,
    )
  }
}
