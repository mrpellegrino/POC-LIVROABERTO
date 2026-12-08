import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  sanitizeTextForSpeech,
  SynthesizeSpeechError,
  SynthesizeSpeechUseCase,
} from '@/usecases/synthesize-speech.usecase'
import {
  normalizeAudioFormat,
  TranscribeAudioError,
  TranscribeAudioUseCase,
} from '@/usecases/transcribe-audio.usecase'

const originalEnv = { ...process.env }

beforeEach(() => {
  process.env = {
    ...originalEnv,
    OPENROUTER_API_KEY: 'sk-or-test-key',
    OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1',
  }
  delete process.env.OPENROUTER_TTS_MODEL
  delete process.env.OPENROUTER_STT_MODEL
  delete process.env.OPENROUTER_TTS_VOICE
})

afterEach(() => {
  process.env = { ...originalEnv }
  vi.restoreAllMocks()
})

describe('SynthesizeSpeechUseCase', () => {
  it('sanitizes markdown and evaluation token before synthesis', () => {
    expect(
      sanitizeTextForSpeech('**Ola, Ana!**\n- O que aconteceu?\n[AVALIACAO_CONCLUIDA]'),
    ).toBe('Ola, Ana! O que aconteceu?')
  })

  it('calls OpenRouter /audio/speech with fish-audio/s3-pro:free and returns binary audio', async () => {
    const fakeMp3 = Buffer.from('ID3-fake-mp3-bytes')
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(fakeMp3, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      }),
    )

    const useCase = new SynthesizeSpeechUseCase(fetchMock)
    const result = await useCase.execute({ text: 'Ola Maria, conte sobre Bilbo.' })

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://openrouter.ai/api/v1/audio/speech')
    expect(init?.method).toBe('POST')

    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(body).toEqual({
      model: 'fish-audio/s3-pro:free',
      input: 'Ola Maria, conte sobre Bilbo.',
      response_format: 'mp3',
    })
    expect(result.model).toBe('fish-audio/s3-pro:free')
    expect(result.contentType).toBe('audio/mpeg')
    expect(result.audioBuffer.equals(fakeMp3)).toBe(true)
  })

  it('decodes base64 audio when OpenRouter returns JSON audio payload', async () => {
    const fakeMp3 = Buffer.from('json-audio-bytes')
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ audio: fakeMp3.toString('base64') }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const useCase = new SynthesizeSpeechUseCase(fetchMock)
    const result = await useCase.execute({ text: 'Pergunta de teste' })

    expect(result.audioBuffer.equals(fakeMp3)).toBe(true)
    expect(result.contentType).toBe('audio/mpeg')
  })

  it('maps OpenRouter 429 errors to SynthesizeSpeechError(429)', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('Rate limit exceeded: free-models-per-day', { status: 429 }),
    )

    const useCase = new SynthesizeSpeechUseCase(fetchMock)
    await expect(useCase.execute({ text: 'Teste' })).rejects.toMatchObject({
      name: 'SynthesizeSpeechError',
      statusCode: 429,
    })
  })

  it('rejects empty text with 400', async () => {
    const useCase = new SynthesizeSpeechUseCase(vi.fn())
    await expect(useCase.execute({ text: '   [AVALIACAO_CONCLUIDA]   ' })).rejects.toBeInstanceOf(
      SynthesizeSpeechError,
    )
  })
})

describe('TranscribeAudioUseCase', () => {
  it('normalizes browser audio MIME types accurately', () => {
    expect(normalizeAudioFormat('audio/webm;codecs=opus')).toEqual({
      format: 'webm',
      extension: 'webm',
      contentType: 'audio/webm',
    })
    expect(normalizeAudioFormat('audio/mp4', 'resposta.m4a')).toEqual({
      format: 'm4a',
      extension: 'm4a',
      contentType: 'audio/mp4',
    })
  })

  it('sends multipart audio to OpenRouter /audio/transcriptions using fish-audio/transcribe-2-pro:free', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ text: 'Bilbo encontrou o anel na caverna.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const useCase = new TranscribeAudioUseCase(fetchMock)
    const result = await useCase.execute({
      audioBuffer: Buffer.from('fake-webm-audio'),
      mimeType: 'audio/webm;codecs=opus',
      language: 'pt',
    })

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://openrouter.ai/api/v1/audio/transcriptions')
    expect(init?.body).toBeInstanceOf(FormData)

    const formData = init?.body as FormData
    expect(formData.get('model')).toBe('fish-audio/transcribe-2-pro:free')
    expect(formData.get('language')).toBe('pt')
    expect(result).toEqual({
      text: 'Bilbo encontrou o anel na caverna.',
      model: 'fish-audio/transcribe-2-pro:free',
    })
  })

  it('falls back to JSON input_audio payload when provider requires application/json', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('Expected application/json with input_audio field', { status: 415 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ text: 'Resposta via fallback JSON.' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )

    const audio = Buffer.from('fake-wav-audio')
    const useCase = new TranscribeAudioUseCase(fetchMock)
    const result = await useCase.execute({
      audioBuffer: audio,
      mimeType: 'audio/wav',
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [, secondInit] = fetchMock.mock.calls[1]
    const parsedBody = JSON.parse(String(secondInit?.body)) as {
      model: string
      input_audio: { data: string; format: string }
    }
    expect(parsedBody.model).toBe('fish-audio/transcribe-2-pro:free')
    expect(parsedBody.input_audio).toEqual({
      data: audio.toString('base64'),
      format: 'wav',
    })
    expect(result.text).toBe('Resposta via fallback JSON.')
  })

  it('rejects empty audio buffer with TranscribeAudioError(400)', async () => {
    const useCase = new TranscribeAudioUseCase(vi.fn())
    await expect(useCase.execute({ audioBuffer: Buffer.alloc(0) })).rejects.toBeInstanceOf(
      TranscribeAudioError,
    )
  })
})
