import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { embed, embedMany } from 'ai'
import { sql } from '@/lib/db'

export type IndexProgressStage =
  | 'extracting'
  | 'chunking'
  | 'embedding'
  | 'finalizing'
  | 'done'

export type IndexProgressUpdate = {
  stage: IndexProgressStage
  progress: number
  message: string
  currentChunk?: number
  totalChunks?: number
}

type IndexProgressCallback = (update: IndexProgressUpdate) => Promise<void> | void

function toVectorLiteral(values: number[]): string {
  return `[${values.join(',')}]`
}

const TEST_CHAT_MODEL = 'test-chat-model'
const TEST_EMBEDDING_MODEL = 'test-embedding-model'

function cleanEnvValue(value: string | undefined) {
  const normalized = value?.trim()
  return normalized ? normalized : undefined
}

function chatModelId() {
  return cleanEnvValue(process.env.OPENROUTER_CHAT_MODEL) ?? TEST_CHAT_MODEL
}

function embeddingModelId() {
  return cleanEnvValue(process.env.OPENROUTER_EMBEDDING_MODEL) ?? TEST_EMBEDDING_MODEL
}

function embeddingDimension() {
  const parsed = Number.parseInt(process.env.EMBEDDING_DIM ?? '768', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 768
}

function embeddingBatchSize() {
  const parsed = Number.parseInt(process.env.EMBEDDING_BATCH_SIZE ?? '24', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 24
}

function isFreeModel(modelId: string) {
  return modelId.toLowerCase().includes(':free')
}

function embeddingBatchDelayMs(modelId: string) {
  if (process.env.NODE_ENV === 'test') return 0
  const envDelay = process.env.EMBEDDING_BATCH_DELAY_MS
  if (envDelay !== undefined) {
    const parsed = Number.parseInt(envDelay, 10)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
  }
  return isFreeModel(modelId) ? 3500 : 0
}

function sleep(ms: number) {
  if (ms <= 0) return Promise.resolve()
  return new Promise<void>(resolve => setTimeout(resolve, ms))
}

function isDailyQuotaError(error: unknown) {
  const text = collectErrorText(error).toLowerCase()
  return text.includes('free-models-per-day')
}

function isPerMinuteRateLimitError(error: unknown) {
  if (isDailyQuotaError(error)) return false
  const text = collectErrorText(error).toLowerCase()
  return (
    text.includes('free-models-per-min') ||
    text.includes('rate limit') ||
    text.includes('statuscode\n429') ||
    text.includes('statuscode: 429') ||
    text.includes('"code":429')
  )
}

function normalizeEmbeddingDimension(values: number[]): number[] {
  const target = embeddingDimension()
  if (values.length === target) return values
  if (values.length > target) return values.slice(0, target)
  return [...values, ...new Array(target - values.length).fill(0)]
}

function errorMessage(error: unknown, fallback = 'Erro desconhecido.') {
  return error instanceof Error ? error.message : fallback
}

function collectErrorText(error: unknown, seen = new Set<unknown>()): string {
  if (!error || seen.has(error)) return ''
  seen.add(error)

  if (typeof error === 'string') return error
  if (!(error instanceof Object)) return String(error)

  const record = error as Record<string, unknown>
  const parts: string[] = []

  for (const key of ['message', 'responseBody', 'reason', 'code', 'statusCode']) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      parts.push(String(value))
    }
  }

  for (const key of ['lastError', 'cause', 'data']) {
    parts.push(collectErrorText(record[key], seen))
  }

  if (Array.isArray(record.errors)) {
    parts.push(...record.errors.map(item => collectErrorText(item, seen)))
  }

  return parts.filter(Boolean).join('\n')
}

export function isAIRateLimitError(error: unknown) {
  const text = collectErrorText(error).toLowerCase()
  return (
    text.includes('rate limit') ||
    text.includes('free-models-per-day') ||
    text.includes('quota') ||
    text.includes('statuscode\n429') ||
    text.includes('statuscode: 429') ||
    text.includes('"code":429')
  )
}

export function formatAIErrorMessage(error: unknown) {
  if (isAIRateLimitError(error)) {
    return 'A cota diaria do modelo gratuito no OpenRouter acabou. Troque OPENROUTER_CHAT_MODEL/OPENROUTER_EMBEDDING_MODEL para modelos com creditos ou aguarde o reset da cota.'
  }

  return errorMessage(error, 'Erro inesperado ao chamar a IA.')
}

function openRouterApiKey() {
  return cleanEnvValue(process.env.OPENROUTER_API_KEY)
}

function openRouterHeaders() {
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

export function isOpenRouterConfigured() {
  const normalized = openRouterApiKey() ?? ''
  return Boolean(
    normalized &&
    !normalized.includes('<openrouter-api-key>'),
  )
}

export function isAIConfigured() {
  const hasModels = Boolean(
    cleanEnvValue(process.env.OPENROUTER_CHAT_MODEL) &&
    cleanEnvValue(process.env.OPENROUTER_EMBEDDING_MODEL),
  )
  if (!hasModels) return false
  return isOpenRouterConfigured()
}

export function assertAIConfigured() {
  if (process.env.NODE_ENV === 'test') return

  if (!isAIConfigured()) {
    throw new Error(
      'Configure OPENROUTER_API_KEY, OPENROUTER_CHAT_MODEL e OPENROUTER_EMBEDDING_MODEL no .env.local.',
    )
  }
}

function openRouterProvider() {
  return createOpenAICompatible({
    name: 'openrouter',
    apiKey: openRouterApiKey(),
    baseURL: cleanEnvValue(process.env.OPENROUTER_BASE_URL) ?? 'https://openrouter.ai/api/v1',
    headers: openRouterHeaders(),
    includeUsage: true,
    supportsStructuredOutputs: true,
  })
}

export function getChatModel() {
  assertAIConfigured()
  return openRouterProvider().chatModel(chatModelId())
}

/**
 * Splits text into overlapping chunks by word count.
 */
export function chunkText(text: string, size = 500, overlap = 50): string[] {
  const words = text.split(/\s+/).filter(word => word.length > 0)
  if (words.length === 0) return []

  const chunks: string[] = []
  let start = 0

  while (start < words.length) {
    const end = Math.min(start + size, words.length)
    const chunk = words.slice(start, end).join(' ').trim()
    if (chunk) chunks.push(chunk)
    if (end === words.length) break
    start += Math.max(size - overlap, 1)
  }

  return chunks
}

export async function generateEmbedding(text: string): Promise<number[]> {
  assertAIConfigured()
  const configuredModel = embeddingModelId()

  const runEmbedding = async (modelId: string) =>
    embed({
      model: openRouterProvider().embeddingModel(modelId),
      value: text,
      maxRetries: 0,
    })

  const result = await runEmbedding(configuredModel)
  const embedding = result.embedding

  return normalizeEmbeddingDimension(embedding)
}

export async function generateEmbeddingsBatch(
  texts: string[],
  onRateLimitWait?: (waitMs: number, attempt: number, maxAttempts: number) => Promise<void> | void,
): Promise<number[][]> {
  if (texts.length === 0) return []
  assertAIConfigured()
  const configuredModel = embeddingModelId()
  const retryDelaysMs =
    process.env.NODE_ENV === 'test' ? [0, 0, 0] : [15_000, 30_000, 60_000, 65_000]

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      const result = await embedMany({
        model: openRouterProvider().embeddingModel(configuredModel),
        values: texts,
        maxParallelCalls: 1,
        maxRetries: 0,
      })

      return result.embeddings.map(normalizeEmbeddingDimension)
    } catch (error) {
      if (isPerMinuteRateLimitError(error) && attempt < retryDelaysMs.length) {
        const waitMs = retryDelaysMs[attempt]
        await onRateLimitWait?.(waitMs, attempt + 1, retryDelaysMs.length)
        await sleep(waitMs)
        continue
      }

      throw error
    }
  }

  throw new Error('Falha ao gerar embeddings apos multiplas tentativas.')
}

async function extractPdfText(pdfBuffer: Buffer): Promise<string> {
  const modulePackage = await import('node:module')
  const createRequireFn =
    (modulePackage as { createRequire?: unknown }).createRequire ??
    (modulePackage as { default?: { createRequire?: unknown } }).default?.createRequire

  if (typeof createRequireFn !== 'function') {
    throw new Error('createRequire indisponivel neste runtime.')
  }

  const require = createRequireFn(import.meta.url)
  const pdfParseModule = require('pdf-parse') as unknown

  const legacyParser =
    typeof pdfParseModule === 'function'
      ? (pdfParseModule as (buffer: Buffer) => Promise<{ text?: string }>)
      : typeof (pdfParseModule as { default?: unknown }).default === 'function'
        ? (pdfParseModule as { default: (buffer: Buffer) => Promise<{ text?: string }> }).default
        : null

  if (legacyParser) {
    const result = await legacyParser(pdfBuffer)
    return result.text ?? ''
  }

  const pdfParseCtor = (pdfParseModule as { PDFParse?: unknown }).PDFParse
  if (typeof pdfParseCtor === 'function') {
    type PdfParseClass = new (args: { data: Uint8Array }) => {
      getText: () => Promise<{ text?: string }>
      destroy: () => Promise<void>
    }
    const parser = new (pdfParseCtor as PdfParseClass)({ data: new Uint8Array(pdfBuffer) })
    try {
      const result = await parser.getText()
      return result.text ?? ''
    } finally {
      await parser.destroy()
    }
  }

  throw new Error('Nao foi possivel inicializar o parser de PDF.')
}

function clampProgress(value: number) {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

async function notifyProgress(
  onProgress: IndexProgressCallback | undefined,
  update: IndexProgressUpdate,
) {
  if (!onProgress) return
  await onProgress({
    ...update,
    progress: clampProgress(update.progress),
  })
}

export async function indexBook(
  bookId: string,
  pdfBuffer: Buffer,
  onProgress?: IndexProgressCallback,
): Promise<number> {
  let text = ''

  await notifyProgress(onProgress, {
    stage: 'extracting',
    progress: 5,
    message: 'Extraindo texto do PDF...',
  })

  try {
    text = await extractPdfText(pdfBuffer)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erro desconhecido ao extrair texto.'
    throw new Error(`Erro ao extrair texto do PDF: ${message}`)
  }

  await notifyProgress(onProgress, {
    stage: 'chunking',
    progress: 15,
    message: 'Dividindo o texto em trechos...',
  })

  try {
    await sql`DELETE FROM chunks WHERE book_id = ${bookId}`
  } catch (deleteError) {
    throw new Error(`Erro ao limpar chunks anteriores: ${errorMessage(deleteError)}`)
  }

  const textChunks = chunkText(text, 500, 50)

  await notifyProgress(onProgress, {
    stage: 'embedding',
    progress: textChunks.length > 0 ? 20 : 90,
    message:
      textChunks.length > 0
        ? `Gerando embeddings (0/${textChunks.length})...`
        : 'PDF sem texto detectavel para indexacao.',
    currentChunk: 0,
    totalChunks: textChunks.length,
  })

  const batchSize = embeddingBatchSize()
  const batchDelayMs = embeddingBatchDelayMs(embeddingModelId())

  for (let start = 0; start < textChunks.length; start += batchSize) {
    const batchChunks = textChunks.slice(start, start + batchSize)
    const batchStartNumber = start + 1
    const batchEndNumber = start + batchChunks.length
    let embeddings: number[][]

    try {
      embeddings = await generateEmbeddingsBatch(batchChunks, async (waitMs, attempt, maxAttempts) => {
        const waitSeconds = Math.max(1, Math.round(waitMs / 1000))
        const progress = 20 + (start / textChunks.length) * 70
        await notifyProgress(onProgress, {
          stage: 'embedding',
          progress,
          message: `Limite por minuto do OpenRouter atingido (lote ${batchStartNumber}-${batchEndNumber}/${textChunks.length}). Aguardando ${waitSeconds}s para tentar novamente (${attempt}/${maxAttempts})...`,
          currentChunk: start,
          totalChunks: textChunks.length,
        })
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erro desconhecido na geracao de embedding.'
      throw new Error(`Erro ao gerar embedding dos chunks ${batchStartNumber}-${batchEndNumber}: ${message}`)
    }

    for (let offset = 0; offset < batchChunks.length; offset += 1) {
      const chunk = batchChunks[offset]
      const embedding = embeddings[offset]

      if (!embedding) {
        throw new Error(`Embedding ausente para o chunk ${start + offset + 1}.`)
      }

      try {
        await sql`INSERT INTO chunks (book_id, conteudo, embedding) VALUES (${bookId}, ${chunk}, ${toVectorLiteral(embedding)})`
      } catch (error) {
        throw new Error(`Erro ao inserir chunk: ${errorMessage(error)}`)
      }
    }

    const currentChunk = batchEndNumber
    const progress = 20 + (currentChunk / textChunks.length) * 70
    await notifyProgress(onProgress, {
      stage: 'embedding',
      progress,
      message: `Gerando embeddings (${currentChunk}/${textChunks.length})...`,
      currentChunk,
      totalChunks: textChunks.length,
    })

    if (currentChunk < textChunks.length && batchDelayMs > 0) {
      await sleep(batchDelayMs)
    }
  }

  await notifyProgress(onProgress, {
    stage: 'finalizing',
    progress: 95,
    message: 'Finalizando indexacao...',
  })

  try {
    await sql`UPDATE books SET indexado_em = ${new Date().toISOString()} WHERE id = ${bookId}`
  } catch (bookUpdateError) {
    throw new Error(`Erro ao atualizar status do livro: ${errorMessage(bookUpdateError)}`)
  }

  await notifyProgress(onProgress, {
    stage: 'done',
    progress: 100,
    message: `Indexacao concluida. ${textChunks.length} chunks processados.`,
    currentChunk: textChunks.length,
    totalChunks: textChunks.length,
  })

  return textChunks.length
}

export async function retrieveContext(bookId: string, query: string, topK = 5): Promise<string> {
  const queryEmbedding = await generateEmbedding(query)

  let data: Array<{ conteudo: string; similarity: number }> = []
  try {
    data = await sql`SELECT * FROM match_chunks(${toVectorLiteral(queryEmbedding)}, ${bookId}, ${topK})`
  } catch (error) {
    throw new Error(`Retrieval error: ${errorMessage(error)}`)
  }

  if (!data || data.length === 0) return ''

  return data
    .map((chunk, index) => `[Trecho ${index + 1}]\n${chunk.conteudo}`)
    .join('\n\n')
}

export function buildSystemPrompt(bookTitulo: string, alunoNome: string, context: string): string {
  return `Voce e um avaliador de leitura para o livro "${bookTitulo}".

REGRAS ABSOLUTAS:
- NUNCA revele a resposta correta; apenas avalie e faca a proxima pergunta
- Faca UMA pergunta por mensagem
- Na primeira mensagem, cumprimente o aluno pelo nome: "${alunoNome}"
- Formule perguntas factuais usando SOMENTE detalhes presentes no CONTEXTO DO LIVRO
- Nao invente falas, nomes, objetos, motivacoes ou acontecimentos que nao aparecam nos trechos recuperados
- Nao coloque uma fala entre aspas a menos que ela esteja literalmente no CONTEXTO DO LIVRO
- Se o contexto recuperado nao sustentar uma pergunta especifica, faca uma pergunta mais ampla sobre a resposta do aluno ou sobre compreensao geral, sem afirmar detalhes novos do enredo
- Cubra ao longo da conversa: conhecimento factual do enredo, personagens e motivacoes, interpretacao de temas, consistencia das respostas e evidencias especificas de leitura
- Adapte a dificuldade conforme as respostas do aluno
- Seja encorajador, mas honesto
- Nao insista indefinidamente no mesmo ponto: no maximo 2 reformulacoes quando o aluno errar ou travar, depois avance para o proximo criterio
- Nao fique mais de 3 perguntas seguidas no mesmo topico
- Mantenha uma matriz interna de cobertura da rubrica (factual, personagens, interpretacao, consistencia, especificidade)
- Quando houver evidencia suficiente (mesmo parcial) para TODOS os criterios, encerre a avaliacao
- No encerramento, escreva uma mensagem curta de fechamento e, na linha final, inclua exatamente: [AVALIACAO_CONCLUIDA]
- NUNCA use [AVALIACAO_CONCLUIDA] antes de realmente finalizar a entrevista

CONTEXTO DO LIVRO (use para avaliar as respostas do aluno):
${context || 'Contexto nao disponivel; faca apenas perguntas gerais e nao introduza detalhes factuais novos.'}

Inicie com uma mensagem de boas-vindas e a primeira pergunta.`
}
