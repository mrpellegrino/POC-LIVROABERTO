import { NextRequest, NextResponse } from 'next/server'
import {
  ResumeBookIndexingError,
  ResumeBookIndexingUseCase,
} from '@/usecases/resume-book-indexing.usecase'

export const runtime = 'nodejs'

type RouteContext = {
  params: Promise<{ bookId: string }>
}

export async function POST(_request: NextRequest, context: RouteContext) {
  try {
    const { bookId } = await context.params
    const useCase = new ResumeBookIndexingUseCase()
    const result = await useCase.execute(bookId)
    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof ResumeBookIndexingError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }

    const message = error instanceof Error ? error.message : 'Erro inesperado ao retomar indexacao.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
