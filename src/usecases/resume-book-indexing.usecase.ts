import fs from 'node:fs/promises'
import path from 'node:path'
import { sql } from '@/lib/db'
import { indexBook, isAIConfigured, type IndexProgressUpdate } from '@/lib/rag'

export class ResumeBookIndexingError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message)
    this.name = 'ResumeBookIndexingError'
  }
}

export type ResumeBookIndexingResult = {
  success: true
  bookId: string
  chunkCount: number
  resumedFromChunk: number
}

type BookRecord = {
  id: string
  titulo: string
  storage_path: string | null
  index_status: string | null
  index_progress: number | null
}

type ProgressPatch = {
  index_status?: 'idle' | 'processing' | 'completed' | 'failed'
  index_progress?: number
  index_message?: string | null
  index_error?: string | null
  index_started_at?: string | null
  index_finished_at?: string | null
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Erro inesperado ao retomar indexacao.'
}

export function resolveLocalBookFilePath(storagePath: string, cwd = process.cwd()): string {
  const booksRoot = path.resolve(cwd, 'tmp', 'books')
  const relativePath = storagePath.replace(/^books\//, '')
  const resolved = path.resolve(booksRoot, relativePath)

  if (!resolved.startsWith(`${booksRoot}${path.sep}`)) {
    throw new ResumeBookIndexingError('Caminho do arquivo PDF invalido.', 400)
  }

  return resolved
}

export class ResumeBookIndexingUseCase {
  private async updateProgress(bookId: string, patch: ProgressPatch) {
    try {
      const entries = Object.entries(patch).filter(([, value]) => value !== undefined)
      if (entries.length === 0) return

      const setClauses = entries.map(([key], index) => `${key} = $${index + 2}`)
      const values = [bookId, ...entries.map(([, value]) => value)]

      await sql.unsafe(`UPDATE books SET ${setClauses.join(', ')} WHERE id = $1`, values)
    } catch (error) {
      const message = errorMessage(error).toLowerCase()
      if (message.includes('column') && message.includes('does not exist')) {
        return
      }
      console.error('Falha ao atualizar progresso de retomada:', errorMessage(error))
    }
  }

  async execute(bookId: string): Promise<ResumeBookIndexingResult> {
    const normalizedBookId = bookId.trim()
    if (!normalizedBookId) {
      throw new ResumeBookIndexingError('bookId e obrigatorio.', 400)
    }

    if (!isAIConfigured()) {
      throw new ResumeBookIndexingError(
        'Configure o OpenRouter e os modelos de chat e embedding para retomar a indexacao.',
        400,
      )
    }

    const rows = await sql<BookRecord[]>`
      SELECT id, titulo, storage_path, index_status, index_progress
      FROM books
      WHERE id = ${normalizedBookId}
      LIMIT 1
    `

    const book = rows[0]
    if (!book) {
      throw new ResumeBookIndexingError('Livro nao encontrado.', 404)
    }

    if (book.index_status === 'processing') {
      throw new ResumeBookIndexingError('Este livro ja esta em processamento.', 409)
    }

    if (book.index_status !== 'failed') {
      throw new ResumeBookIndexingError(
        'Somente livros com indexacao interrompida por erro podem ser retomados.',
        400,
      )
    }

    if (!book.storage_path) {
      throw new ResumeBookIndexingError(
        'Nenhum PDF salvo foi encontrado para este livro. Envie o arquivo novamente.',
        400,
      )
    }

    const localFilePath = resolveLocalBookFilePath(book.storage_path)
    let pdfBuffer: Buffer

    try {
      pdfBuffer = await fs.readFile(localFilePath)
    } catch {
      throw new ResumeBookIndexingError(
        'O arquivo PDF salvo nao foi encontrado no servidor. Exclua e envie o livro novamente.',
        404,
      )
    }

    const countRows = await sql<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count
      FROM chunks
      WHERE book_id = ${normalizedBookId}
    `
    const resumedFromChunk = Number(countRows[0]?.count ?? 0)
    let lastProgress = Number(book.index_progress ?? 0)
    let lastProgressMessage =
      resumedFromChunk > 0
        ? `Retomando indexacao a partir do chunk ${resumedFromChunk + 1}...`
        : 'Retomando indexacao...'

    await this.updateProgress(normalizedBookId, {
      index_status: 'processing',
      index_progress: lastProgress,
      index_message: lastProgressMessage,
      index_error: null,
      index_finished_at: null,
    })

    try {
      const chunkCount = await indexBook(
        normalizedBookId,
        pdfBuffer,
        async (progress: IndexProgressUpdate) => {
          lastProgress = progress.progress
          lastProgressMessage = progress.message
          console.info(
            `[indexacao][retomada][${normalizedBookId}] ${progress.progress}% ${progress.message}`,
          )
          await this.updateProgress(normalizedBookId, {
            index_status: progress.stage === 'done' ? 'completed' : 'processing',
            index_progress: progress.progress,
            index_message: progress.message,
            index_error: null,
            index_finished_at: progress.stage === 'done' ? new Date().toISOString() : null,
          })
        },
        { resume: true },
      )

      return {
        success: true,
        bookId: normalizedBookId,
        chunkCount,
        resumedFromChunk,
      }
    } catch (error) {
      const message = errorMessage(error)
      console.error(`[indexacao][retomada][${normalizedBookId}] erro: ${message}`)
      await this.updateProgress(normalizedBookId, {
        index_status: 'failed',
        index_progress: lastProgress,
        index_message: lastProgressMessage,
        index_error: message,
        index_finished_at: new Date().toISOString(),
      })

      throw new ResumeBookIndexingError(`Falha ao retomar indexacao: ${message}`, 500)
    }
  }
}
