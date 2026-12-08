'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport } from 'ai'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChatMessage } from '@/components/chat-message'
import { OralEvaluation } from '@/components/oral-evaluation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { EvaluationMode } from '@/lib/types'
import { ArrowLeft, BookOpen, Check, Send, Sparkles } from 'lucide-react'

const EVALUATION_DONE_TOKEN = '[AVALIACAO_CONCLUIDA]'

function extractMessageText(message: { parts?: Array<{ type?: string; text?: string }> }) {
  return (
    message.parts
      ?.filter(part => part.type === 'text')
      .map(part => part.text ?? '')
      .join('') ?? ''
  )
}

function cleanAssistantText(text: string) {
  return text.replaceAll(EVALUATION_DONE_TOKEN, '').trim()
}

function ChatContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const sessionId = searchParams.get('sessionId') ?? ''
  const bookId = searchParams.get('bookId') ?? ''
  const mode: EvaluationMode = searchParams.get('mode') === 'oral' ? 'oral' : 'escrita'
  const initializedRef = useRef(false)
  const autoFinishTriggeredRef = useRef(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const [finishing, setFinishing] = useState(false)
  const [finishError, setFinishError] = useState<string | null>(null)

  const { messages, status, sendMessage, error } = useChat({
    transport: new DefaultChatTransport({
      api: '/api/chat',
      body: {
        sessionId,
        bookId,
        mode,
      },
    }),
  })

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, status])

  useEffect(() => {
    if (!sessionId || !bookId || initializedRef.current) return
    initializedRef.current = true
    sendMessage({ text: '__init__' })
  }, [bookId, sendMessage, sessionId])

  const modelMarkedDone = useMemo(
    () =>
      messages.some(
        message =>
          message.role === 'assistant' &&
          extractMessageText(message).includes(EVALUATION_DONE_TOKEN),
      ),
    [messages],
  )

  const handleFinish = useCallback(async () => {
    if (!sessionId) return
    setFinishError(null)
    setFinishing(true)

    const response = await fetch('/api/diagnostico', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    })

    if (!response.ok) {
      setFinishing(false)
      setFinishError('Nao foi possivel gerar o diagnostico agora.')
      return
    }

    const data = (await response.json()) as { sessionId?: string }
    if (data.sessionId) {
      router.push(`/resultado/${data.sessionId}`)
      return
    }

    setFinishing(false)
    setFinishError('Nao foi possivel abrir o resultado.')
  }, [router, sessionId])

  useEffect(() => {
    if (mode === 'oral' || !modelMarkedDone || autoFinishTriggeredRef.current) return
    autoFinishTriggeredRef.current = true
    void handleFinish()
  }, [handleFinish, mode, modelMarkedDone])

  if (mode === 'oral') {
    return (
      <OralEvaluation
        messages={messages}
        status={status}
        error={error}
        finishing={finishing}
        finishError={finishError}
        modelMarkedDone={modelMarkedDone}
        extractMessageText={extractMessageText}
        cleanAssistantText={cleanAssistantText}
        onSendMessage={text => sendMessage({ text })}
        onFinish={handleFinish}
        onBack={() => router.back()}
      />
    )
  }

  return (
    <main className="mx-auto flex h-screen max-w-3xl flex-col px-4 sm:px-6">
      <header className="flex items-center justify-between border-b border-border/70 py-4">
        <div className="flex items-center gap-3">
          <button type="button" aria-label="Voltar" className="rounded-full p-2 text-muted-foreground transition hover:bg-muted hover:text-primary" onClick={() => router.back()}><ArrowLeft className="size-4" /></button>
          <div className="flex size-9 items-center justify-center rounded-xl bg-secondary text-primary"><BookOpen className="size-4" /></div>
          <div><p className="eyebrow">LuminiAi</p><h1 className="font-semibold text-primary">Conversa de leitura</h1></div>
        </div>
        <Button size="sm" className="rounded-full" onClick={handleFinish} disabled={finishing}>
          <Check className="size-3.5" />
          {finishing ? 'Gerando diagnostico...' : 'Concluir avaliacao'}
        </Button>
      </header>

      <section className="flex-1 space-y-5 overflow-y-auto py-6 sm:py-8">
        {messages.length === 0 ? <div className="flex h-full items-center justify-center text-center"><div className="max-w-sm space-y-3"><div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary"><Sparkles className="size-5" /></div><p className="font-semibold text-primary">Vamos conversar sobre o livro.</p><p className="text-sm leading-relaxed text-muted-foreground">Responda com suas palavras. O avaliador vai acompanhar seu raciocinio ao longo da conversa.</p></div></div> : null}
        {messages
          .filter(message => {
            const text = extractMessageText(message)
            return !(message.role === 'user' && text === '__init__')
          })
          .map(message => (
            <ChatMessage
              key={message.id}
              role={message.role as 'user' | 'assistant'}
              content={
                message.role === 'assistant'
                  ? cleanAssistantText(extractMessageText(message))
                  : extractMessageText(message)
              }
            />
          ))}

        {(status === 'submitted' || status === 'streaming') && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-bl-sm border border-border/70 bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm">
              <span className="inline-flex gap-1"><i className="size-1.5 animate-pulse rounded-full bg-accent" /><i className="size-1.5 animate-pulse rounded-full bg-accent [animation-delay:150ms]" /><i className="size-1.5 animate-pulse rounded-full bg-accent [animation-delay:300ms]" /></span>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </section>

      <footer className="space-y-2 border-t border-border/70 py-4">
        <form
          className="flex gap-2"
          onSubmit={event => {
            event.preventDefault()
            const target = event.currentTarget.elements.namedItem('msg') as HTMLTextAreaElement | null
            const text = target?.value.trim() ?? ''
            if (!text) return
            sendMessage({ text })
            if (target) target.value = ''
          }}
        >
          <Textarea
            name="msg"
            rows={2}
            className="min-h-12 resize-none rounded-2xl bg-card shadow-sm"
            disabled={modelMarkedDone || finishing}
            placeholder="Digite sua resposta..."
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <Button
            type="submit"
            size="icon-lg"
            className="self-end rounded-full"
            aria-label="Enviar resposta"
            disabled={status === 'submitted' || status === 'streaming' || modelMarkedDone || finishing}
          >
            <Send className="size-4" />
          </Button>
        </form>

        <p className="text-center text-xs text-muted-foreground">
          {modelMarkedDone
            ? 'Avaliacao encerrada pelo avaliador. Gerando diagnostico...'
            : 'O avaliador encerra automaticamente quando cobrir a rubrica.'}
        </p>
        {error ? (
          <p className="text-center text-xs text-destructive">
            {error.message || 'Nao foi possivel obter uma resposta do avaliador.'}
          </p>
        ) : null}
        {finishError ? (
          <p className="text-center text-xs text-destructive">{finishError}</p>
        ) : null}
      </footer>
    </main>
  )
}

export default function ChatPage() {
  return (
    <Suspense fallback={<main className="p-6 text-center text-sm text-muted-foreground">Carregando chat...</main>}>
      <ChatContent />
    </Suspense>
  )
}
