'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getRubrica, getDiagnosticos, updateRubricaPeso } from '@/app/actions'
import type { Book, RubricaCriterio } from '@/lib/types'

type DiagnosticoRow = {
  id: string
  session_id: string
  score_total: number
  baixa_confianca: boolean
  created_at: string
  sessions: {
    aluno_nome: string
    books: { titulo: string }
  }
}

function statusLabel(book: Book) {
  if (book.index_status === 'processing') return 'Indexando'
  if (book.index_status === 'failed') return 'Falhou'
  if (book.indexado_em || book.index_status === 'completed') return 'Indexado'
  return 'Pendente'
}

function statusVariant(book: Book): 'outline' | 'secondary' | 'destructive' {
  if (book.index_status === 'failed') return 'destructive'
  if (book.indexado_em || book.index_status === 'completed') return 'outline'
  return 'secondary'
}

function progressValue(book: Book) {
  const raw = Number(book.index_progress ?? 0)
  if (!Number.isFinite(raw)) return 0
  return Math.max(0, Math.min(100, Math.round(raw)))
}

function isProcessing(book: Book) {
  return book.index_status === 'processing'
}

function canResume(book: Book) {
  return book.index_status === 'failed' && Boolean(book.storage_path)
}

export default function AdminPage() {
  const router = useRouter()
  const [books, setBooks] = useState<Book[]>([])
  const [rubrica, setRubrica] = useState<RubricaCriterio[]>([])
  const [diagnosticos, setDiagnosticos] = useState<DiagnosticoRow[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tituloLivro, setTituloLivro] = useState('')
  const [arquivoLivro, setArquivoLivro] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [resumingBookId, setResumingBookId] = useState<string | null>(null)
  const [deletingBookId, setDeletingBookId] = useState<string | null>(null)
  const [uploadMessage, setUploadMessage] = useState<string | null>(null)
  const [savingRubrica, setSavingRubrica] = useState(false)
  const [rubricaError, setRubricaError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const totalRubrica = useMemo(
    () => rubrica.reduce((acc, criterio) => acc + Number(criterio.peso), 0),
    [rubrica],
  )
  const processingBooks = useMemo(
    () => books.filter(book => isProcessing(book)),
    [books],
  )
  const hasRunningProcess = uploading || Boolean(resumingBookId) || processingBooks.length > 0

  const loadBooks = useCallback(async () => {
    const response = await fetch('/api/admin/livros')
    const payload = await response.json()

    if (!response.ok) {
      throw new Error(
        typeof payload?.error === 'string' ? payload.error : 'Falha ao carregar livros.',
      )
    }

    setBooks(Array.isArray(payload) ? (payload as Book[]) : [])
  }, [])

  useEffect(() => {
    loadAll()
  }, [])

  useEffect(() => {
    const hasRunningIndexing = hasRunningProcess
    if (!hasRunningIndexing) return

    const interval = window.setInterval(() => {
      void loadBooks()
    }, 1200)

    return () => window.clearInterval(interval)
  }, [hasRunningProcess, loadBooks])

  async function loadAll() {
    try {
      setLoadError(null)

      const [booksResponse, rubricaResponse, diagnosticosResponse] = await Promise.all([
        fetch('/api/admin/livros'),
        getRubrica(),
        getDiagnosticos(),
      ])

      const booksPayload = await booksResponse.json()
      if (!booksResponse.ok) {
        throw new Error(
          typeof booksPayload?.error === 'string' ? booksPayload.error : 'Falha ao carregar livros.',
        )
      }

      setBooks(Array.isArray(booksPayload) ? (booksPayload as Book[]) : [])
      setRubrica(
        Array.isArray(rubricaResponse)
          ? (rubricaResponse as unknown as RubricaCriterio[])
          : [],
      )
      setDiagnosticos(
        Array.isArray(diagnosticosResponse)
          ? (diagnosticosResponse as unknown as DiagnosticoRow[])
          : [],
      )
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Falha ao carregar o painel.')
      setBooks([])
      setRubrica([])
      setDiagnosticos([])
    }
  }

  async function handleUpload() {
    const file = arquivoLivro
    const titulo = tituloLivro.trim()

    if (!titulo) {
      setUploadMessage('Informe o titulo do livro.')
      return
    }

    if (!file) {
      setUploadMessage('Selecione um arquivo PDF.')
      return
    }

    setUploading(true)
    setUploadMessage(null)

    const form = new FormData()
    form.append('titulo', titulo)
    form.append('file', file)

    try {
      void loadBooks()

      const response = await fetch('/api/admin/livros', {
        method: 'POST',
        body: form,
      })

      const payload = (await response.json()) as { error?: string; chunkCount?: number }
      if (!response.ok) {
        throw new Error(payload.error ?? 'Falha ao processar upload do livro.')
      }

      await loadBooks()
      setTituloLivro('')
      setArquivoLivro(null)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      setUploadMessage(`Upload concluido. ${payload.chunkCount ?? 0} chunks indexados.`)
    } catch (error) {
      await loadBooks()
      setUploadMessage(error instanceof Error ? error.message : 'Falha no upload.')
    } finally {
      setUploading(false)
    }
  }

  async function handleResumeBook(book: Book) {
    setResumingBookId(book.id)
    setUploadMessage(null)

    try {
      void loadBooks()

      const response = await fetch(`/api/admin/livros/${book.id}/retomar`, {
        method: 'POST',
      })

      const payload = (await response.json()) as {
        error?: string
        chunkCount?: number
        resumedFromChunk?: number
      }

      if (!response.ok) {
        throw new Error(payload.error ?? 'Falha ao retomar indexacao.')
      }

      await loadBooks()
      setUploadMessage(
        `Retomada concluida para "${book.titulo}". ${payload.chunkCount ?? 0} chunks indexados no total.`,
      )
    } catch (error) {
      await loadBooks()
      setUploadMessage(error instanceof Error ? error.message : 'Falha ao retomar indexacao.')
    } finally {
      setResumingBookId(null)
    }
  }

  async function handleDeleteBook(book: Book) {
    const confirmed = window.confirm(`Excluir o livro "${book.titulo}"?`)
    if (!confirmed) return

    setDeletingBookId(book.id)
    setUploadMessage(null)

    try {
      const response = await fetch('/api/admin/livros', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookId: book.id }),
      })

      const payload = (await response.json()) as { error?: string }
      if (!response.ok) {
        throw new Error(payload.error ?? 'Falha ao excluir livro.')
      }

      setBooks(prev => prev.filter(item => item.id !== book.id))
      setUploadMessage(`Livro "${book.titulo}" excluido.`)
    } catch (error) {
      setUploadMessage(error instanceof Error ? error.message : 'Falha ao excluir livro.')
    } finally {
      setDeletingBookId(null)
    }
  }

  function updatePeso(chave: string, valor: string) {
    setRubrica(prev =>
      prev.map(criterio =>
        criterio.chave === chave
          ? { ...criterio, peso: Number.parseFloat(valor) || 0 }
          : criterio,
      ),
    )
  }

  async function saveRubrica() {
    if (Math.abs(totalRubrica - 100) > 0.01) {
      setRubricaError(`Soma deve ser 100%. Atual: ${totalRubrica.toFixed(1)}%`)
      return
    }

    setRubricaError(null)
    setSavingRubrica(true)

    for (const criterio of rubrica) {
      await updateRubricaPeso(criterio.id, criterio.peso)
    }

    setSavingRubrica(false)
  }

  return (
    <main className="page-shell mx-auto max-w-5xl space-y-7">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-3">
          <p className="eyebrow">LuminiAi / visao docente</p>
          <h1 className="display-serif text-4xl text-primary sm:text-5xl">Painel do professor</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">Organize os livros, ajuste a rubrica e acompanhe os diagnosticos de leitura da turma.</p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-10 rounded-full px-4"
          onClick={() => router.push('/')}
        >
          <ArrowLeft className="size-4" />
          Voltar para a home
        </Button>
      </header>

      {loadError ? (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {loadError}
        </p>
      ) : null}

      <Tabs defaultValue="livros">
        <TabsList>
          <TabsTrigger value="livros">Livros</TabsTrigger>
          <TabsTrigger value="rubrica">Rubrica</TabsTrigger>
          <TabsTrigger value="diagnosticos">Diagnosticos</TabsTrigger>
        </TabsList>

        <TabsContent value="livros" className="space-y-3 pt-4">
          {hasRunningProcess ? (
            <Card className="relative overflow-hidden border-primary/30 bg-primary/5">
              <div className="processing-sheen absolute inset-0" />
              <CardContent className="relative flex items-center justify-between gap-4 py-4">
                <div className="space-y-1">
                  <p className="flex items-center gap-2 text-sm font-semibold">
                    <span className="inline-flex size-2 rounded-full bg-primary animate-pulse" />
                    Processamento em andamento
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {uploading
                      ? 'Enviando o novo PDF e preparando a indexacao.'
                      : resumingBookId
                        ? 'Retomando a geracao de embeddings de onde parou.'
                        : `${processingBooks.length} livro(s) com indexacao em execucao.`}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  <div className="processing-spinner" />
                  <span>Acompanhe o progresso abaixo</span>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card className="border-dashed">
            <CardHeader>
              <CardTitle>Novo livro em PDF</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="titulo-livro" className="text-sm font-medium">
                  Titulo do livro
                </label>
                <Input
                  id="titulo-livro"
                  value={tituloLivro}
                  placeholder="Ex.: O Hobbit"
                  onChange={event => setTituloLivro(event.target.value)}
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="arquivo-livro" className="text-sm font-medium">
                  Arquivo PDF
                </label>
                <input
                  id="arquivo-livro"
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-primary-foreground"
                  onChange={event => {
                    setArquivoLivro(event.target.files?.[0] ?? null)
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  Ao selecionar o arquivo, o navegador abre o dialogo dos seus arquivos locais.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <Button type="button" onClick={handleUpload} disabled={uploading}>
                  {uploading ? 'Enviando e indexando...' : 'Cadastrar livro e gerar embeddings'}
                </Button>
                {arquivoLivro ? (
                  <span className="text-sm text-muted-foreground">{arquivoLivro.name}</span>
                ) : null}
              </div>
            </CardContent>
          </Card>

          {uploadMessage ? (
            <p className="text-sm text-muted-foreground">{uploadMessage}</p>
          ) : null}

          <p className="text-sm font-medium">Livros enviados</p>
          {books.map(book => (
            <Card
              key={book.id}
              className={isProcessing(book) ? 'relative overflow-hidden border-primary/30 shadow-sm' : ''}
            >
              {isProcessing(book) ? <div className="processing-sheen absolute inset-0" /> : null}
              <CardContent className="flex flex-col gap-4 pt-4 md:flex-row md:items-center md:justify-between">
                <div className="relative space-y-2">
                  <p className="font-medium">{book.titulo}</p>
                  <p className="text-sm text-muted-foreground">
                    {book.indexado_em
                      ? `Indexado em ${new Date(book.indexado_em).toLocaleDateString('pt-BR')}`
                      : 'Nao indexado'}
                  </p>
                  {isProcessing(book) ? (
                    <div className="mt-2 w-56 space-y-1">
                      <p className="flex items-center gap-2 text-xs font-medium text-primary">
                        <span className="processing-spinner size-3 border-[2px]" />
                        {book.index_message ?? 'Indexando...'} ({progressValue(book)}%)
                      </p>
                      <div className="h-1.5 w-full overflow-hidden rounded bg-muted">
                        <div
                          className="processing-progress-bar h-full transition-all"
                          style={{ width: `${progressValue(book)}%` }}
                        />
                      </div>
                    </div>
                  ) : null}
                  {book.index_status === 'failed' ? (
                    <div className="mt-1 space-y-1">
                      <p className="text-xs text-destructive">
                        {book.index_error ?? 'Falha na indexacao'}
                      </p>
                      {(book.indexed_chunks ?? 0) > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {book.indexed_chunks} chunks ja salvos ({progressValue(book)}%). Voce pode retomar de onde parou.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="relative rounded-xl border border-dashed bg-muted/30 p-4 md:min-w-72">
                  <p className="text-sm font-medium">Status da indexacao</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Badge
                      variant={statusVariant(book)}
                      className={isProcessing(book) ? 'border-primary/40 bg-primary/10 text-primary animate-pulse' : ''}
                    >
                      {statusLabel(book)}
                    </Badge>
                    {canResume(book) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={
                          resumingBookId === book.id ||
                          deletingBookId === book.id ||
                          book.index_status === 'processing'
                        }
                        onClick={() => handleResumeBook(book)}
                      >
                        {resumingBookId === book.id ? 'Retomando...' : 'Retomar'}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={
                        deletingBookId === book.id ||
                        resumingBookId === book.id ||
                        book.index_status === 'processing'
                      }
                      onClick={() => handleDeleteBook(book)}
                    >
                      {deletingBookId === book.id ? 'Excluindo...' : 'Excluir'}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}

          {books.length === 0 ? (
            <Card>
              <CardContent className="pt-6 text-sm text-muted-foreground">
                Nenhum livro foi enviado ainda.
              </CardContent>
            </Card>
          ) : null}
        </TabsContent>

        <TabsContent value="rubrica" className="pt-4">
          <Card>
            <CardHeader>
              <CardTitle>Pesos da Rubrica</CardTitle>
            </CardHeader>

            <CardContent className="space-y-3">
              {rubrica.map(criterio => (
                <div key={criterio.id} className="flex items-center gap-3">
                  <span className="flex-1 text-sm">{criterio.label}</span>
                  <div className="flex items-center gap-1">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      value={criterio.peso}
                      className="w-20 text-right"
                      onChange={event => updatePeso(criterio.chave, event.target.value)}
                    />
                    <span className="text-sm text-muted-foreground">%</span>
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between border-t pt-3">
                <p className="text-sm font-medium">Total: {totalRubrica.toFixed(1)}%</p>
                <div className="flex items-center gap-3">
                  {rubricaError ? (
                    <p className="text-sm text-destructive">{rubricaError}</p>
                  ) : null}
                  <Button type="button" size="sm" onClick={saveRubrica} disabled={savingRubrica}>
                    {savingRubrica ? 'Salvando...' : 'Salvar'}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="diagnosticos" className="pt-4">
          <Card>
            <CardContent className="pt-4">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="pb-2 font-medium">Aluno</th>
                    <th className="pb-2 font-medium">Livro</th>
                    <th className="pb-2 font-medium">Data</th>
                    <th className="pb-2 text-right font-medium">Score</th>
                    <th className="pb-2" />
                  </tr>
                </thead>
                <tbody>
                  {diagnosticos.map(item => (
                    <tr key={item.id} className="border-b last:border-0">
                      <td className="py-3">{item.sessions?.aluno_nome}</td>
                      <td className="py-3">{item.sessions?.books?.titulo}</td>
                      <td className="py-3 text-muted-foreground">
                        {new Date(item.created_at).toLocaleDateString('pt-BR')}
                      </td>
                      <td className="py-3 text-right font-medium">
                        {Number(item.score_total ?? 0).toFixed(1)}/10
                        {item.baixa_confianca ? (
                          <Badge variant="destructive" className="ml-2 text-xs">
                            !
                          </Badge>
                        ) : null}
                      </td>
                      <td className="py-3 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => window.open(`/resultado/${item.session_id}`, '_blank')}
                        >
                          Ver
                        </Button>
                      </td>
                    </tr>
                  ))}

                  {diagnosticos.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-muted-foreground">
                        Nenhum diagnostico ainda
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </main>
  )
}
