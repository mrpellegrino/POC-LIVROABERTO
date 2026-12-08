import { NextResponse } from 'next/server'
import {
  TranscribeAudioError,
  TranscribeAudioUseCase,
} from '@/usecases/transcribe-audio.usecase'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  try {
    const formData = await request.formData().catch(() => null)
    if (!formData) {
      return NextResponse.json(
        { error: 'Envie o audio usando multipart/form-data.' },
        { status: 400 },
      )
    }

    const file = formData.get('file')
    if (!(file instanceof Blob)) {
      return NextResponse.json(
        { error: 'Campo "file" com o audio gravado e obrigatorio.' },
        { status: 400 },
      )
    }

    const languageField = formData.get('language')
    const language = typeof languageField === 'string' ? languageField : 'pt'
    const filename = file instanceof File ? file.name : 'resposta.webm'
    const audioBuffer = Buffer.from(await file.arrayBuffer())

    const useCase = new TranscribeAudioUseCase()
    const result = await useCase.execute({
      audioBuffer,
      mimeType: file.type,
      filename,
      language,
    })

    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof TranscribeAudioError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }

    const message = error instanceof Error ? error.message : 'Erro inesperado ao transcrever audio.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
