import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSql, mockSqlUnsafe, mockReadFile, mockIndexBook, mockIsAIConfigured } = vi.hoisted(() => ({
  mockSql: vi.fn(),
  mockSqlUnsafe: vi.fn(),
  mockReadFile: vi.fn(),
  mockIndexBook: vi.fn(),
  mockIsAIConfigured: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  sql: Object.assign(mockSql, { unsafe: mockSqlUnsafe }),
}))

vi.mock('node:fs/promises', () => ({
  default: {
    readFile: mockReadFile,
  },
}))

vi.mock('@/lib/rag', () => ({
  indexBook: mockIndexBook,
  isAIConfigured: mockIsAIConfigured,
}))

beforeEach(() => {
  mockSql.mockReset()
  mockSqlUnsafe.mockReset().mockResolvedValue([])
  mockReadFile.mockReset()
  mockIndexBook.mockReset()
  mockIsAIConfigured.mockReset().mockReturnValue(true)
})

describe('ResumeBookIndexingUseCase', () => {
  it('rejects resuming a book that did not fail', async () => {
    mockSql.mockResolvedValueOnce([
      {
        id: 'book-1',
        titulo: 'O Hobbit',
        storage_path: 'books/book-1/o-hobbit.pdf',
        index_status: 'completed',
        index_progress: 100,
      },
    ])

    const { ResumeBookIndexingUseCase } = await import('@/usecases/resume-book-indexing.usecase')
    const useCase = new ResumeBookIndexingUseCase()

    await expect(useCase.execute('book-1')).rejects.toThrow(
      'Somente livros com indexacao interrompida por erro podem ser retomados.',
    )
    expect(mockIndexBook).not.toHaveBeenCalled()
  })

  it('resumes a failed book from existing chunks using saved PDF', async () => {
    mockSql
      .mockResolvedValueOnce([
        {
          id: 'book-1',
          titulo: 'O Hobbit',
          storage_path: 'books/book-1/o-hobbit.pdf',
          index_status: 'failed',
          index_progress: 29,
        },
      ])
      .mockResolvedValueOnce([{ count: 26 }])

    mockReadFile.mockResolvedValueOnce(Buffer.from('%PDF-fake'))
    mockIndexBook.mockResolvedValueOnce(208)

    const { ResumeBookIndexingUseCase } = await import('@/usecases/resume-book-indexing.usecase')
    const useCase = new ResumeBookIndexingUseCase()

    const result = await useCase.execute('book-1')

    expect(result).toEqual({
      success: true,
      bookId: 'book-1',
      chunkCount: 208,
      resumedFromChunk: 26,
    })
    expect(mockIndexBook).toHaveBeenCalledWith(
      'book-1',
      expect.any(Buffer),
      expect.any(Function),
      { resume: true },
    )
  })

  it('preserves last progress when interrupted by an error during resume', async () => {
    mockSql
      .mockResolvedValueOnce([
        {
          id: 'book-1',
          titulo: 'O Hobbit',
          storage_path: 'books/book-1/o-hobbit.pdf',
          index_status: 'failed',
          index_progress: 29,
        },
      ])
      .mockResolvedValueOnce([{ count: 26 }])

    mockReadFile.mockResolvedValueOnce(Buffer.from('%PDF-fake'))
    mockIndexBook.mockImplementationOnce(async (_bookId, _buffer, onProgress) => {
      await onProgress?.({
        stage: 'embedding',
        progress: 45,
        message: 'Gerando embeddings (74/208)...',
        currentChunk: 74,
        totalChunks: 208,
      })
      throw new Error('Rate limit exceeded: free-models-per-min.')
    })

    const { ResumeBookIndexingUseCase } = await import('@/usecases/resume-book-indexing.usecase')
    const useCase = new ResumeBookIndexingUseCase()

    await expect(useCase.execute('book-1')).rejects.toThrow('free-models-per-min')

    const lastUpdateCall = mockSqlUnsafe.mock.calls.at(-1)
    expect(lastUpdateCall).toBeDefined()
    expect(lastUpdateCall?.[1]).toContain('failed')
    expect(lastUpdateCall?.[1]).toContain(45)
  })
})
