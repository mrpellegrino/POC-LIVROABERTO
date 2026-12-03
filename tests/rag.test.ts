import { beforeEach, describe, expect, it, vi } from 'vitest'
import { chunkText } from '@/lib/rag'

const { mockSql } = vi.hoisted(() => ({
  mockSql: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  sql: mockSql,
}))

vi.mock('ai', async importOriginal => {
  const actual = await importOriginal<typeof import('ai')>()
  return {
    ...actual,
    embed: vi.fn().mockResolvedValue({ embedding: new Array(1536).fill(0.1) }),
  }
})

beforeEach(() => {
  mockSql.mockReset()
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
