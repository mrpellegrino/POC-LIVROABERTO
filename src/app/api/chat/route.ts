import { NextResponse } from 'next/server'
import { convertToModelMessages, streamText, type UIMessage } from 'ai'
import { z } from 'zod'
import {
  buildSystemPrompt,
  formatAIErrorMessage,
  getChatModel,
  isAIRateLimitError,
  retrieveContext,
} from '@/lib/rag'
import { sql } from '@/lib/db'

const EVALUATION_DONE_TOKEN = '[AVALIACAO_CONCLUIDA]'

const chatBodySchema = z.object({
  sessionId: z.string().uuid(),
  bookId: z.string().uuid(),
  messages: z.array(z.any()),
})

function extractMessageText(message: UIMessage): string {
  return (
    message.parts
      .filter(part => part.type === 'text')
      .map(part => part.text)
      .join('')
      .trim() ?? ''
  )
}

function stripEvaluationDoneToken(text: string): string {
  return text.replaceAll(EVALUATION_DONE_TOKEN, '').trim()
}

function buildChatRetrievalQuery(bookTitulo: string, messages: UIMessage[], latestUserText: string) {
  const recentTranscript = messages
    .filter(message => !(message.role === 'user' && extractMessageText(message) === '__init__'))
    .slice(-8)
    .map(message => {
      const speaker = message.role === 'assistant' ? 'Avaliador' : 'Aluno'
      return `${speaker}: ${extractMessageText(message)}`
    })
    .filter(line => line.trim().length > 0)
    .join('\n')

  if (recentTranscript) {
    return `Livro: ${bookTitulo}
Ultima resposta do aluno: ${latestUserText || 'sem resposta textual'}
Historico recente da avaliacao:
${recentTranscript}

Recupere trechos do livro que ajudem a avaliar a ultima resposta e a formular a proxima pergunta com base factual.`
  }

  return `Livro: ${bookTitulo}
Recupere uma cena concreta do livro para iniciar uma avaliacao de leitura com pergunta factual baseada no texto.`
}

async function appendMessageIfChanged(sessionId: string, role: 'user' | 'assistant', conteudo: string) {
  if (!conteudo.trim()) return

  const latest = await sql`
    SELECT conteudo
    FROM messages
    WHERE session_id = ${sessionId} AND role = ${role}
    ORDER BY created_at DESC
    LIMIT 1
  `

  if (latest.length > 0 && latest[0].conteudo === conteudo) return

  await sql`
    INSERT INTO messages (session_id, role, conteudo)
    VALUES (${sessionId}, ${role}, ${conteudo})
  `
}

export async function POST(request: Request) {
  try {
    const parsed = chatBodySchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Payload invalido para chat.' },
        { status: 400 },
      )
    }

    const { sessionId, bookId, messages } = parsed.data
    const uiMessages = messages as UIMessage[]

    let book: { titulo: string } | null
    try {
      const books = await sql`SELECT titulo FROM books WHERE id = ${bookId}`
      book = books.length > 0 ? (books[0] as unknown as { titulo: string }) : null
    } catch {
      book = null
    }

    if (!book) {
      return NextResponse.json({ error: 'Livro nao encontrado.' }, { status: 404 })
    }

    let session: { aluno_nome: string } | null
    try {
      const sessions = await sql`SELECT aluno_nome FROM sessions WHERE id = ${sessionId}`
      session = sessions.length > 0 ? (sessions[0] as unknown as { aluno_nome: string }) : null
    } catch {
      session = null
    }

    if (!session) {
      return NextResponse.json({ error: 'Sessao nao encontrada.' }, { status: 404 })
    }

    const latestUserMessage = [...uiMessages].reverse().find(message => message.role === 'user')
    const latestUserText = latestUserMessage ? extractMessageText(latestUserMessage) : ''

    if (latestUserText && latestUserText !== '__init__') {
      await appendMessageIfChanged(sessionId, 'user', latestUserText)
    }

    let context = ''
    try {
      const retrievalQuery = buildChatRetrievalQuery(book.titulo, uiMessages, latestUserText)
      context = await retrieveContext(bookId, retrievalQuery, 8)
    } catch (error) {
      if (isAIRateLimitError(error)) throw error
      context = ''
    }

    const filteredMessages = uiMessages.filter(
      message => !(message.role === 'user' && extractMessageText(message) === '__init__'),
    )

    const promptMessages =
      filteredMessages.length > 0
        ? filteredMessages
        : [
            {
              id: 'init',
              role: 'user',
              parts: [{ type: 'text', text: 'Inicie a avaliacao agora.' }],
            } satisfies UIMessage,
          ]

    const modelMessages = await convertToModelMessages(promptMessages)

    const result = streamText({
      model: getChatModel(),
      system: buildSystemPrompt(book.titulo, session.aluno_nome, context),
      messages: modelMessages,
      temperature: 0.4,
      maxRetries: 0,
      onError: ({ error }) => {
        console.error(formatAIErrorMessage(error))
      },
      onFinish: async ({ text }) => {
        const assistantText = stripEvaluationDoneToken(text)
        if (assistantText) {
          await appendMessageIfChanged(sessionId, 'assistant', assistantText)
        }
      },
    })

    return result.toUIMessageStreamResponse({
      onError: error => formatAIErrorMessage(error),
    })
  } catch (error) {
    const message = formatAIErrorMessage(error)
    return NextResponse.json({ error: message }, { status: isAIRateLimitError(error) ? 429 : 500 })
  }
}
