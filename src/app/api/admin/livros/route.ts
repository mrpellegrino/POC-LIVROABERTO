import { NextRequest, NextResponse } from 'next/server'
import { indexBook, isAIConfigured } from '@/lib/rag'
import { sql } from '@/lib/db'
import fs from 'node:fs/promises'
import path from 'node:path'

export const runtime = 'nodejs'

function sanitizeFilename(filename: string) {
  const trimmed = filename.trim()
  const lastDotIndex = trimmed.lastIndexOf('.')
  const hasExtension = lastDotIndex > 0 && lastDotIndex < trimmed.length - 1

  const namePart = hasExtension ? trimmed.slice(0, lastDotIndex) : trimmed
  const extensionPart = hasExtension ? trimmed.slice(lastDotIndex + 1) : 'pdf'

  const normalizedName = namePart
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')

  const normalizedExtension = extensionPart
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toLowerCase()

  const safeName = normalizedName || 'arquivo'
  const safeExtension = normalizedExtension || 'pdf'
  return `${safeName}.${safeExtension}`
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  return 'Erro inesperado no upload.'
}

async function updateIndexProgress(
  bookId: string,
  patch: {
    index_status?: 'idle' | 'processing' | 'completed' | 'failed'
    index_progress?: number
    index_message?: string | null
    index_error?: string | null
    index_started_at?: string | null
    index_finished_at?: string | null
  },
) {
  try {
    const entries = Object.entries(patch).filter(([, value]) => value !== undefined)

    if (entries.length === 0) return

    const setClauses = entries.map(([key], index) => `${key} = $${index + 2}`)
    const values = [bookId, ...entries.map(([, value]) => value)]

    await sql.unsafe(
      `UPDATE books SET ${setClauses.join(', ')} WHERE id = $1`,
      values,
    )
  } catch (error) {
    const message = errorMessage(error).toLowerCase()
    if (message.includes('column') && message.includes('does not exist')) {
      return
    }

    console.error('Falha ao atualizar progresso de indexacao:', errorMessage(error))
  }
}

export async function GET() {
  try {
    const data = await sql`
      SELECT
        b.id,
        b.titulo,
        b.storage_path,
        b.indexado_em,
        b.index_status,
        b.index_progress,
        b.index_message,
        b.index_error,
        b.index_started_at,
        b.index_finished_at,
        COALESCE(c.indexed_chunks, 0)::int AS indexed_chunks
      FROM books b
      LEFT JOIN (
        SELECT book_id, COUNT(*)::int AS indexed_chunks
        FROM chunks
        GROUP BY book_id
      ) c ON c.book_id = b.id
      ORDER BY b.titulo
    `
    return NextResponse.json(data)
  } catch (error) {
    const message = errorMessage(error).toLowerCase()
    if (message.includes('column') && message.includes('does not exist')) {
      try {
        const fallback = await sql`SELECT id, titulo, storage_path, indexado_em FROM books ORDER BY titulo`
        return NextResponse.json(fallback)
      } catch (fallbackError) {
        return NextResponse.json({ error: errorMessage(fallbackError) }, { status: 500 })
      }
    }
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!isAIConfigured()) {
      return NextResponse.json(
        { error: 'Configure o OpenRouter e os modelos de chat e embedding no .env.local para indexar PDFs.' },
        { status: 400 },
      )
    }

    let formData: FormData
    try {
      formData = await request.formData()
    } catch (error) {
      return NextResponse.json(
        { error: `Falha ao ler o formData: ${errorMessage(error)}` },
        { status: 400 },
      )
    }

    const rawBookId = String(formData.get('bookId') ?? '').trim()
    const titulo = String(formData.get('titulo') ?? '').trim()
    const file = formData.get('file') as File | null

    if (!file || (!rawBookId && !titulo)) {
      return NextResponse.json(
        { error: 'Informe o titulo do livro e selecione um PDF.' },
        { status: 400 },
      )
    }

    let bookId = rawBookId

    if (!bookId) {
      try {
        const result = await sql`
          INSERT INTO books (titulo)
          VALUES (${titulo})
          RETURNING id
        `
        bookId = String(result[0]?.id ?? '')
      } catch (createError) {
        return NextResponse.json(
          { error: `Falha ao cadastrar livro: ${errorMessage(createError)}` },
          { status: 500 },
        )
      }
    }

    if (!bookId) {
      return NextResponse.json(
        { error: 'Nao foi possivel criar o livro para indexacao.' },
        { status: 500 },
      )
    }

    await updateIndexProgress(bookId, {
      index_status: 'processing',
      index_progress: 1,
      index_message: 'Recebendo arquivo...',
      index_error: null,
      index_started_at: new Date().toISOString(),
      index_finished_at: null,
    })
    console.info(`[indexacao][${bookId}] 1% Recebendo arquivo...`)

    let buffer: Buffer
    try {
      buffer = Buffer.from(await file.arrayBuffer())
    } catch (error) {
      return NextResponse.json(
        { error: `Falha ao ler o arquivo enviado: ${errorMessage(error)}` },
        { status: 400 },
      )
    }

    const safeFilename = sanitizeFilename(file.name)
    const storagePath = `books/${bookId}/${safeFilename}`

    await updateIndexProgress(bookId, {
      index_status: 'processing',
      index_progress: 5,
      index_message: 'Enviando PDF para o storage...',
      index_error: null,
    })
    console.info(`[indexacao][${bookId}] 5% Enviando PDF para o storage...`)

    try {
      const dir = path.join(process.cwd(), 'tmp', 'books', bookId)
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(path.join(dir, safeFilename), buffer)
    } catch (uploadError) {
      await updateIndexProgress(bookId, {
        index_status: 'failed',
        index_progress: 0,
        index_message: 'Falha ao salvar o arquivo localmente.',
        index_error: errorMessage(uploadError),
        index_finished_at: new Date().toISOString(),
      })

      return NextResponse.json(
        { error: `Falha ao salvar arquivo: ${errorMessage(uploadError)}` },
        { status: 500 },
      )
    }

    try {
      await sql`
        UPDATE books SET
          storage_path = ${storagePath},
          index_status = 'processing',
          index_progress = 10,
          index_message = 'Iniciando indexacao...',
          index_error = null
        WHERE id = ${bookId}
      `
    } catch (updateError) {
      await updateIndexProgress(bookId, {
        index_status: 'failed',
        index_progress: 0,
        index_message: 'Falha ao atualizar metadados do livro.',
        index_error: errorMessage(updateError),
        index_finished_at: new Date().toISOString(),
      })

      return NextResponse.json(
        { error: `Falha ao atualizar storage_path no book: ${errorMessage(updateError)}` },
        { status: 500 },
      )
    }

    let chunkCount = 0
    let lastProgress = 10
    let lastProgressMessage = 'Falha na indexacao.'
    try {
      chunkCount = await indexBook(bookId, buffer, async progress => {
        lastProgress = progress.progress
        lastProgressMessage = progress.message
        console.info(
          `[indexacao][${bookId}] ${progress.progress}% ${progress.message}`,
        )
        await updateIndexProgress(bookId, {
          index_status: progress.stage === 'done' ? 'completed' : 'processing',
          index_progress: progress.progress,
          index_message: progress.message,
          index_error: null,
          index_finished_at:
            progress.stage === 'done' ? new Date().toISOString() : null,
        })
      })
    } catch (error) {
      const message = errorMessage(error)
      console.error(`[indexacao][${bookId}] erro: ${message}`)
      await updateIndexProgress(bookId, {
        index_status: 'failed',
        index_progress: lastProgress,
        index_message: lastProgressMessage,
        index_error: message,
        index_finished_at: new Date().toISOString(),
      })

      return NextResponse.json(
        { error: `Falha na indexacao do PDF: ${message}` },
        { status: 500 },
      )
    }

    return NextResponse.json({ success: true, chunkCount, bookId })
  } catch (error) {
    const message = errorMessage(error)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const payload = await request.json().catch(() => null)
    const bookId = String(payload?.bookId ?? '').trim()

    if (!bookId) {
      return NextResponse.json({ error: 'bookId e obrigatorio.' }, { status: 400 })
    }

    let storagePath: string | null = null

    try {
      const rows = await sql`
        SELECT storage_path
        FROM books
        WHERE id = ${bookId}
        LIMIT 1
      `

      if (!rows[0]) {
        return NextResponse.json({ error: 'Livro nao encontrado.' }, { status: 404 })
      }

      storagePath = rows[0].storage_path ?? null
    } catch (error) {
      return NextResponse.json(
        { error: `Falha ao localizar livro: ${errorMessage(error)}` },
        { status: 500 },
      )
    }

    try {
      await sql`DELETE FROM books WHERE id = ${bookId}`
    } catch (error) {
      const message = errorMessage(error).toLowerCase()
      if (message.includes('violates foreign key constraint')) {
        return NextResponse.json(
          { error: 'Nao foi possivel excluir este livro porque ele ja possui sessoes vinculadas.' },
          { status: 409 },
        )
      }

      return NextResponse.json(
        { error: `Falha ao excluir livro: ${errorMessage(error)}` },
        { status: 500 },
      )
    }

    const localBookDir = path.join(process.cwd(), 'tmp', 'books', bookId)
    await fs.rm(localBookDir, { recursive: true, force: true }).catch(() => undefined)

    if (storagePath) {
      const relativeFilePath = storagePath.replace(/^books\//, '')
      const localFilePath = path.join(process.cwd(), 'tmp', 'books', relativeFilePath)
      await fs.rm(localFilePath, { force: true }).catch(() => undefined)
    }

    return NextResponse.json({ success: true, bookId })
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 })
  }
}
