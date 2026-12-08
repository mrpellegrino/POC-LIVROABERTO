'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { BookCard } from '@/components/book-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getBooks, createSession } from '@/app/actions'
import type { Book, EvaluationMode } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ArrowRight, BookOpen, Mic, PenLine, Sparkles } from 'lucide-react'

export default function HomePage() {
  const router = useRouter()
  const [alunoNome, setAlunoNome] = useState('')
  const [evaluationMode, setEvaluationMode] = useState<EvaluationMode>('escrita')
  const [books, setBooks] = useState<Book[]>([])
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null)
  const [loadingBooks, setLoadingBooks] = useState(true)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function loadBooks() {
      setLoadingBooks(true)
      try {
        const booksData = await getBooks()
        setBooks((booksData as any) ?? [])
      } catch (booksError: any) {
        setError(booksError.message)
      }

      setLoadingBooks(false)
    }

    loadBooks()
  }, [])

  async function startSession() {
    if (!alunoNome.trim()) {
      setError('Informe o nome do aluno.')
      return
    }

    if (!selectedBookId) {
      setError('Selecione um livro.')
      return
    }

    setError(null)
    setStarting(true)

    const { data, error: sessionError } = await createSession(alunoNome.trim(), selectedBookId)

    setStarting(false)

    if (sessionError || !data) {
      setError(sessionError?.message ?? 'Nao foi possivel iniciar a avaliacao.')
      return
    }

    router.push(`/chat?sessionId=${data.id}&bookId=${selectedBookId}&mode=${evaluationMode}`)
  }

  return (
    <main className="page-shell">
      <div className="mx-auto w-full max-w-5xl space-y-10">
        <header className="fade-up grid gap-8 md:grid-cols-[1fr_auto] md:items-end">
          <div className="space-y-4">
            <p className="eyebrow">LuminiAi / leitura que conversa</p>
            <h1 className="display-serif max-w-3xl text-5xl leading-[0.95] text-primary sm:text-7xl">A leitura ganha voz.</h1>
            <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">Uma avaliacao de leitura feita em conversa: o aluno pensa, explica e mostra o que entendeu do livro.</p>
          </div>
          <div className="hidden rounded-full border border-primary/15 bg-card/70 p-5 text-primary shadow-sm md:block">
            <BookOpen className="size-12 stroke-[1.2]" />
          </div>
        </header>

        <div className="paper-panel fade-up grid gap-8 rounded-[1.25rem] p-5 sm:p-8 md:grid-cols-[0.72fr_1.28fr]" style={{ animationDelay: '100ms' }}>
          <div className="flex flex-col justify-between gap-8">
            <div className="space-y-5">
              <div className="flex size-11 items-center justify-center rounded-2xl bg-secondary text-primary"><Sparkles className="size-5" /></div>
              <div className="space-y-2">
                <p className="text-lg font-semibold text-primary">Comece uma nova conversa</p>
                <p className="text-sm leading-relaxed text-muted-foreground">Escolha o livro e converse com o avaliador sobre personagens, acontecimentos e sentidos da obra.</p>
              </div>
            </div>
            <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">01 / Identificacao</p>
          </div>
          <div className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="aluno_nome" className="text-sm font-medium">
              Nome do aluno
            </label>
            <Input
              id="aluno_nome"
              placeholder="Digite o nome completo"
              value={alunoNome}
              onChange={event => setAlunoNome(event.target.value)}
            />
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium">Tipo de avaliacao</p>
            <div
              role="radiogroup"
              aria-label="Tipo de avaliacao"
              className="grid gap-3 sm:grid-cols-2"
            >
              <button
                type="button"
                role="radio"
                aria-checked={evaluationMode === 'escrita'}
                onClick={() => setEvaluationMode('escrita')}
                className={cn(
                  'flex items-start gap-3 rounded-2xl border bg-card p-4 text-left transition-all hover:-translate-y-0.5 hover:border-primary/60 hover:shadow-md',
                  evaluationMode === 'escrita' &&
                    'border-primary bg-secondary/60 ring-2 ring-primary/20',
                )}
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-primary">
                  <PenLine className="size-4" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-primary">Escrita</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Converse digitando suas respostas no chat com o avaliador.
                  </p>
                </div>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={evaluationMode === 'oral'}
                onClick={() => setEvaluationMode('oral')}
                className={cn(
                  'flex items-start gap-3 rounded-2xl border bg-card p-4 text-left transition-all hover:-translate-y-0.5 hover:border-primary/60 hover:shadow-md',
                  evaluationMode === 'oral' &&
                    'border-primary bg-secondary/60 ring-2 ring-primary/20',
                )}
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-primary">
                  <Mic className="size-4" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-primary">Oral</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Ouca as perguntas em voz alta e responda falando pelo microfone.
                  </p>
                </div>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium">Selecione o livro</p>

            {loadingBooks ? (
              <p className="text-sm text-muted-foreground">Carregando livros...</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {books.map(book => (
                  <BookCard
                    key={book.id}
                    book={book}
                    selected={selectedBookId === book.id}
                    onSelect={setSelectedBookId}
                  />
                ))}
              </div>
            )}
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button className="h-11 rounded-full px-5" onClick={startSession} disabled={starting || loadingBooks}>
              {starting ? 'Iniciando...' : 'Iniciar avaliacao'} <ArrowRight className="size-4" />
            </Button>
            <Button variant="ghost" className="h-11 rounded-full" onClick={() => router.push('/admin')}>
              Painel do professor
            </Button>
          </div>
          </div>
        </div>
      </div>
    </main>
  )
}
