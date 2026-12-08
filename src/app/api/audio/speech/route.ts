import { NextResponse } from 'next/server'
import { z } from 'zod'
import {
  SynthesizeSpeechError,
  SynthesizeSpeechUseCase,
} from '@/usecases/synthesize-speech.usecase'

export const runtime = 'nodejs'

const speechBodySchema = z.object({
  text: z.string().min(1),
  responseFormat: z.enum(['mp3', 'wav', 'pcm']).optional(),
  voice: z.string().optional(),
})

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const parsed = speechBodySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Informe um texto valido para sintetizar o audio.' },
        { status: 400 },
      )
    }

    const useCase = new SynthesizeSpeechUseCase()
    const result = await useCase.execute(parsed.data)

    return new NextResponse(new Uint8Array(result.audioBuffer), {
      status: 200,
      headers: {
        'Content-Type': result.contentType,
        'Cache-Control': 'no-store',
        'X-Audio-Model': result.model,
      },
    })
  } catch (error) {
    if (error instanceof SynthesizeSpeechError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }

    const message = error instanceof Error ? error.message : 'Erro inesperado ao gerar audio.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
