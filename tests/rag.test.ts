import { beforeEach, describe, expect, it, vi } from 'vitest'
import { chunkText } from '@/lib/rag'

const { mockSql, mockEmbed, mockEmbedMany } = vi.hoisted(() => ({
  mockSql: vi.fn(),
  mockEmbed: vi.fn(),
  mockEmbedMany: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  sql: mockSql,
}))

vi.mock('ai', async importOriginal => {
  const actual = await importOriginal<typeof import('ai')>()
  return {
    ...actual,
    embed: mockEmbed,
    embedMany: mockEmbedMany,
  }
})

beforeEach(() => {
  mockSql.mockReset()
  mockEmbed.mockReset().mockResolvedValue({ embedding: new Array(1536).fill(0.1) })
  mockEmbedMany.mockReset().mockImplementation(async ({ values }: { values: string[] }) => ({
    embeddings: values.map(() => new Array(1536).fill(0.1)),
  }))
})

describe('chunkText', () => {
  it('returns single chunk for short text', () => {
    const chunks = chunkText('Hello world', 100, 10)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toBe('Hello world')
  })

  it('splits long text into multiple chunks', () => {
    const words = Array.from({ length: 200 }, (_, i) => `word${i}`)
    const chunks = chunkText(words.join(' '), 50, 10)
    expect(chunks.length).toBeGreaterThan(1)
  })

  it('includes overlap between consecutive chunks', () => {
    const words = Array.from({ length: 100 }, (_, i) => `word${i}`)
    const chunks = chunkText(words.join(' '), 50, 10)
    const lastWordOfFirst = chunks[0].split(' ').at(-1)
    expect(lastWordOfFirst).toBeDefined()
    expect(chunks[1]).toContain(lastWordOfFirst as string)
  })

  it('does not return empty chunks', () => {
    const chunks = chunkText('   ', 100, 10)
    chunks.forEach(chunk => expect(chunk.trim().length).toBeGreaterThan(0))
    expect(chunks).toHaveLength(0)
  })
})

describe('retrieveContext', () => {
  it('returns formatted context string from top chunks', async () => {
    mockSql.mockResolvedValueOnce([
      { conteudo: 'Bilbo Baggins viveu em um buraco no chao', similarity: 0.92 },
      { conteudo: 'O buraco era confortavel e aconchegante', similarity: 0.85 },
    ])

    const { retrieveContext } = await import('@/lib/rag')
    const context = await retrieveContext('book-id-123', 'Onde Bilbo vive?')

    expect(context).toContain('Bilbo Baggins')
    expect(context).toContain('[Trecho 1]')
    expect(mockSql).toHaveBeenCalledOnce()
  })

  it('calls match_chunks with book id before topK', async () => {
    mockSql.mockResolvedValueOnce([
      { conteudo: 'Bilbo encontrou Gollum nas cavernas', similarity: 0.9 },
    ])

    const { retrieveContext } = await import('@/lib/rag')
    await retrieveContext('book-id-123', 'Quem Bilbo encontrou?', 7)

    expect(mockSql).toHaveBeenCalledOnce()
    expect(mockSql.mock.calls[0][2]).toBe('book-id-123')
    expect(mockSql.mock.calls[0][3]).toBe(7)
  })
})

describe('buildSystemPrompt', () => {
  it('requires factual questions to be grounded in retrieved context', async () => {
    const { buildSystemPrompt } = await import('@/lib/rag')
    const prompt = buildSystemPrompt('O Hobbit', 'Ana', '[Trecho 1]\nBilbo encontra Gollum.')

    expect(prompt).toContain('usando SOMENTE detalhes presentes no CONTEXTO DO LIVRO')
    expect(prompt).toContain('Nao invente falas')
    expect(prompt).toContain('Nao coloque uma fala entre aspas')
  })
})

describe('generateEmbeddingsBatch', () => {
  it('embeds multiple chunks in a single embedMany call and normalizes dimensions', async () => {
    const { generateEmbeddingsBatch } = await import('@/lib/rag')
    const vectors = await generateEmbeddingsBatch(['trecho 1', 'trecho 2', 'trecho 3'])

    expect(mockEmbedMany).toHaveBeenCalledOnce()
    expect(vectors).toHaveLength(3)
    expect(vectors[0]).toHaveLength(768)
  })

  it('retries automatically when hitting free-models-per-min rate limit', async () => {
    mockEmbedMany
      .mockRejectedValueOnce(new Error('Rate limit exceeded: free-models-per-min.'))
      .mockResolvedValueOnce({ embeddings: [new Array(1024).fill(0.2), new Array(1024).fill(0.3)] })

    const onWait = vi.fn()
    const { generateEmbeddingsBatch } = await import('@/lib/rag')
    const vectors = await generateEmbeddingsBatch(['a', 'b'], onWait)

    expect(mockEmbedMany).toHaveBeenCalledTimes(2)
    expect(onWait).toHaveBeenCalledOnce()
    expect(vectors).toHaveLength(2)
    expect(vectors[0]).toHaveLength(768)
  })

  it('does not retry on daily quota exhaustion (free-models-per-day)', async () => {
    mockEmbedMany.mockRejectedValueOnce(new Error('Rate limit exceeded: free-models-per-day.'))

    const { generateEmbeddingsBatch } = await import('@/lib/rag')
    await expect(generateEmbeddingsBatch(['a'])).rejects.toThrow('free-models-per-day')
    expect(mockEmbedMany).toHaveBeenCalledTimes(1)
  })
})
