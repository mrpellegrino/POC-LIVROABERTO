'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChatMessage } from '@/components/chat-message'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useVoiceRecorder, type RecordingCompleteMeta } from '@/hooks/use-voice-recorder'
import { cn } from '@/lib/utils'
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  Play,
  RotateCcw,
  Send,
  Square,
  Volume2,
  X,
} from 'lucide-react'

type ChatLikeMessage = {
  id: string
  role: string
  parts?: Array<{ type?: string; text?: string }>
}

type OralPhase =
  | 'thinking'
  | 'synthesizing'
  | 'awaiting_playback'
  | 'speaking'
  | 'ready_to_speak'
  | 'listening'
  | 'transcribing'
  | 'finishing'

type OralEvaluationProps = {
  messages: ChatLikeMessage[]
  status: string
  error: Error | undefined
  finishing: boolean
  finishError: string | null
  modelMarkedDone: boolean
  extractMessageText: (message: ChatLikeMessage) => string
  cleanAssistantText: (text: string) => string
  onSendMessage: (text: string) => void
  onFinish: () => Promise<void>
  onBack: () => void
}

const SILENCE_TIMEOUT_MS = 3000

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function OralEvaluation({
  messages,
  status,
  error,
  finishing,
  finishError,
  modelMarkedDone,
  extractMessageText,
  cleanAssistantText,
  onSendMessage,
  onFinish,
  onBack,
}: OralEvaluationProps) {
  const [phase, setPhase] = useState<OralPhase>('thinking')
  const [autoTurns, setAutoTurns] = useState(true)
  const [showTranscript, setShowTranscript] = useState(false)
  const [showTextFallback, setShowTextFallback] = useState(false)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [lastTranscribed, setLastTranscribed] = useState<string | null>(null)

  const audioElementRef = useRef<HTMLAudioElement | null>(null)
  const audioCacheRef = useRef<Map<string, string>>(new Map())
  const lastProcessedAssistantIdRef = useRef<string | null>(null)
  const activeSynthesisAbortRef = useRef<AbortController | null>(null)
  const autoListenTimerRef = useRef<number | null>(null)
  const autoFinishTriggeredRef = useRef(false)
  const autoTurnsRef = useRef(autoTurns)
  autoTurnsRef.current = autoTurns

  const visibleMessages = useMemo(
    () =>
      messages.filter(message => {
        const text = extractMessageText(message)
        return !(message.role === 'user' && text === '__init__')
      }),
    [extractMessageText, messages],
  )

  const latestAssistantMessage = useMemo(() => {
    for (let index = visibleMessages.length - 1; index >= 0; index -= 1) {
      if (visibleMessages[index].role === 'assistant') {
        return visibleMessages[index]
      }
    }
    return null
  }, [visibleMessages])

  const latestAssistantText = latestAssistantMessage
    ? cleanAssistantText(extractMessageText(latestAssistantMessage))
    : ''

  const stopAudioPlayback = useCallback(() => {
    if (autoListenTimerRef.current !== null) {
      window.clearTimeout(autoListenTimerRef.current)
      autoListenTimerRef.current = null
    }
    const audio = audioElementRef.current
    if (audio) {
      audio.onended = null
      audio.onerror = null
      audio.pause()
      audio.currentTime = 0
    }
  }, [])

  const handleRecordingComplete = useCallback(
    async (blob: Blob, meta: RecordingCompleteMeta) => {
      if (blob.size < 400 || meta.durationMs < 350) {
        setNotice('Audio muito curto. Clique em Falar resposta e tente novamente.')
        setPhase('ready_to_speak')
        return
      }

      setAudioError(null)
      setNotice(null)
      setPhase('transcribing')

      try {
        const formData = new FormData()
        const extension = meta.mimeType.includes('mp4')
          ? 'm4a'
          : meta.mimeType.includes('ogg')
            ? 'ogg'
            : 'webm'
        formData.append('file', blob, `resposta.${extension}`)
        formData.append('language', 'pt')

        const response = await fetch('/api/audio/transcriptions', {
          method: 'POST',
          body: formData,
        })

        const payload = (await response.json().catch(() => null)) as
          | { text?: string; error?: string }
          | null

        if (!response.ok) {
          setAudioError(payload?.error ?? 'Nao foi possivel transcrever sua resposta agora.')
          setPhase('ready_to_speak')
          return
        }

        const transcriptText = payload?.text?.trim() ?? ''
        if (!transcriptText) {
          setNotice('Nao consegui identificar sua fala. Tente falar mais perto do microfone.')
          setPhase('ready_to_speak')
          return
        }

        setLastTranscribed(transcriptText)
        setPhase('thinking')
        onSendMessage(transcriptText)
      } catch {
        setAudioError('Falha de conexao ao transcrever o audio. Tente novamente.')
        setPhase('ready_to_speak')
      }
    },
    [onSendMessage],
  )

  const recorder = useVoiceRecorder({
    autoStopOnSilence: autoTurns,
    silenceTimeoutMs: SILENCE_TIMEOUT_MS,
    onRecordingComplete: handleRecordingComplete,
  })

  const beginListening = useCallback(async () => {
    stopAudioPlayback()
    setAudioError(null)
    setNotice(null)

    const started = await recorder.startRecording()
    if (started) {
      setPhase('listening')
    } else {
      setPhase('ready_to_speak')
      setShowTextFallback(true)
    }
  }, [recorder, stopAudioPlayback])

  const triggerAutoFinish = useCallback(() => {
    if (autoFinishTriggeredRef.current) return
    autoFinishTriggeredRef.current = true
    setPhase('finishing')
    void onFinish()
  }, [onFinish])

  const playAudioUrl = useCallback(
    async (audioUrl: string, isFinalTurn: boolean) => {
      stopAudioPlayback()
      setAudioError(null)
      setNotice(null)

      const audio = audioElementRef.current ?? new Audio()
      audioElementRef.current = audio
      audio.src = audioUrl

      audio.onended = () => {
        if (isFinalTurn) {
          triggerAutoFinish()
          return
        }

        if (autoTurnsRef.current) {
          setPhase('ready_to_speak')
          autoListenTimerRef.current = window.setTimeout(() => {
            void beginListening()
          }, 280)
        } else {
          setPhase('ready_to_speak')
        }
      }

      audio.onerror = () => {
        setAudioError('Nao foi possivel reproduzir o audio da pergunta.')
        setPhase(isFinalTurn ? 'finishing' : 'ready_to_speak')
        if (isFinalTurn) {
          triggerAutoFinish()
        }
      }

      try {
        setPhase('speaking')
        await audio.play()
      } catch (playError) {
        const name = playError instanceof DOMException ? playError.name : ''
        if (name === 'NotAllowedError') {
          setPhase('awaiting_playback')
          setNotice('Clique em "Ouvir pergunta" para liberar o audio no navegador.')
        } else {
          setAudioError('Nao foi possivel reproduzir o audio automaticamente.')
          setPhase('ready_to_speak')
        }
      }
    },
    [beginListening, stopAudioPlayback, triggerAutoFinish],
  )

  const speakAssistantMessage = useCallback(
    async (messageId: string, text: string, isFinalTurn: boolean) => {
      if (!text.trim()) {
        if (isFinalTurn) {
          triggerAutoFinish()
        } else {
          setPhase('ready_to_speak')
        }
        return
      }

      const cachedUrl = audioCacheRef.current.get(messageId)
      if (cachedUrl) {
        await playAudioUrl(cachedUrl, isFinalTurn)
        return
      }

      activeSynthesisAbortRef.current?.abort()
      const controller = new AbortController()
      activeSynthesisAbortRef.current = controller

      setAudioError(null)
      setNotice(null)
      setPhase('synthesizing')

      try {
        const response = await fetch('/api/audio/speech', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
          signal: controller.signal,
        })

        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as { error?: string } | null
          setAudioError(
            payload?.error ??
              'Nao foi possivel gerar a voz da pergunta agora. Voce pode ler a transcricao e responder normalmente.',
          )
          setShowTranscript(true)
          if (isFinalTurn) {
            triggerAutoFinish()
          } else {
            setPhase('ready_to_speak')
          }
          return
        }

        const audioBlob = await response.blob()
        const objectUrl = URL.createObjectURL(audioBlob)
        audioCacheRef.current.set(messageId, objectUrl)
        await playAudioUrl(objectUrl, isFinalTurn)
      } catch (fetchError) {
        if (fetchError instanceof DOMException && fetchError.name === 'AbortError') {
          return
        }
        setAudioError(
          'Falha ao carregar o audio da pergunta. Ativamos a transcricao para voce continuar.',
        )
        setShowTranscript(true)
        if (isFinalTurn) {
          triggerAutoFinish()
        } else {
          setPhase('ready_to_speak')
        }
      }
    },
    [playAudioUrl, triggerAutoFinish],
  )

  useEffect(() => {
    if (status === 'submitted' || status === 'streaming') {
      if (phase !== 'thinking') {
        setPhase('thinking')
      }
      return
    }

    if (
      status === 'ready' &&
      latestAssistantMessage &&
      latestAssistantMessage.id !== lastProcessedAssistantIdRef.current
    ) {
      lastProcessedAssistantIdRef.current = latestAssistantMessage.id
      const isFinalTurn =
        modelMarkedDone ||
        extractMessageText(latestAssistantMessage).includes('[AVALIACAO_CONCLUIDA]')
      void speakAssistantMessage(latestAssistantMessage.id, latestAssistantText, isFinalTurn)
    }
  }, [
    extractMessageText,
    latestAssistantMessage,
    latestAssistantText,
    modelMarkedDone,
    phase,
    speakAssistantMessage,
    status,
  ])

  useEffect(() => {
    const cache = audioCacheRef.current
    return () => {
      activeSynthesisAbortRef.current?.abort()
      stopAudioPlayback()
      for (const url of cache.values()) {
        URL.revokeObjectURL(url)
      }
      cache.clear()
    }
  }, [stopAudioPlayback])

  const handleRepeatQuestion = useCallback(() => {
    if (!latestAssistantMessage || !latestAssistantText) return
    if (recorder.isRecording) {
      recorder.cancelRecording()
    }
    void speakAssistantMessage(latestAssistantMessage.id, latestAssistantText, false)
  }, [latestAssistantMessage, latestAssistantText, recorder, speakAssistantMessage])

  const handleFinishClick = useCallback(() => {
    stopAudioPlayback()
    if (recorder.isRecording) {
      recorder.cancelRecording()
    }
    setPhase('finishing')
    void onFinish()
  }, [onFinish, recorder, stopAudioPlayback])

  const isBusyWithAI = phase === 'thinking' || phase === 'synthesizing' || phase === 'transcribing'
  const isSilenceCountingDown =
    phase === 'listening' && recorder.isRecording && recorder.silenceRemainingMs !== null

  const orbStateLabel: Record<OralPhase, string> = {
    thinking: 'Avaliador preparando a proxima pergunta...',
    synthesizing: 'Gerando voz do avaliador...',
    awaiting_playback: 'Pergunta pronta para ouvir',
    speaking: 'Avaliador falando...',
    ready_to_speak: 'Sua vez de responder',
    listening: isSilenceCountingDown
      ? 'Silencio detectado — encerrando resposta...'
      : recorder.speechDetected
        ? 'Captando sua resposta...'
        : 'Microfone aberto — pode falar',
    transcribing: 'Transcrevendo sua resposta...',
    finishing: 'Encerrando e gerando diagnostico...',
  }

  const orbSubLabel: Record<OralPhase, string> = {
    thinking: 'Aguarde um instante enquanto analisamos sua leitura.',
    synthesizing: 'Sintetizando audio em alta naturalidade (Fish Audio S3 Pro).',
    awaiting_playback: 'O navegador pediu confirmacao para iniciar o som.',
    speaking: 'Ouca com atencao. Voce pode responder assim que terminar ou interromper abaixo.',
    ready_to_speak: 'Clique em "Falar resposta" para gravar sua resposta oral.',
    listening: autoTurns
      ? 'Quando terminar de falar, o envio acontece automaticamente apos a contagem de silencio, ou clique em Parar.'
      : 'Clique em "Parar e enviar" quando concluir sua resposta.',
    transcribing: 'Convertendo sua fala em texto (Fish Audio Transcribe 2 Pro).',
    finishing: 'Montando seu relatorio completo de desempenho.',
  }

  const activeScale =
    phase === 'listening'
      ? 1 + recorder.audioLevel * 0.24
      : phase === 'speaking'
        ? 1.06
        : 1

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 sm:px-6">
      <header className="flex items-center justify-between border-b border-border/70 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Voltar"
            className="rounded-full p-2 text-muted-foreground transition hover:bg-muted hover:text-primary"
            onClick={() => {
              stopAudioPlayback()
              recorder.cancelRecording()
              onBack()
            }}
          >
            <ArrowLeft className="size-4" />
          </button>
          <div className="flex size-9 items-center justify-center rounded-xl bg-secondary text-primary">
            <Mic className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="eyebrow">LuminiAi</p>
              <Badge variant="secondary" className="h-5 rounded-full px-2 text-[10px] uppercase">
                Oral
              </Badge>
            </div>
            <h1 className="font-semibold text-primary">Avaliacao por voz</h1>
          </div>
        </div>
        <Button size="sm" className="rounded-full" onClick={handleFinishClick} disabled={finishing}>
          <Check className="size-3.5" />
          {finishing ? 'Gerando diagnostico...' : 'Concluir avaliacao'}
        </Button>
      </header>

      <section className="flex flex-1 flex-col items-center justify-center gap-6 py-8">
        <div className="paper-panel relative flex w-full flex-col items-center gap-6 overflow-hidden rounded-[1.5rem] px-6 py-8 text-center sm:px-10 sm:py-10">
          {/* Voice Orb */}
          <div className="relative flex size-36 items-center justify-center">
            {(phase === 'speaking' || phase === 'listening') && (
              <span
                className={cn(
                  'absolute inset-0 rounded-full opacity-25 transition-transform duration-150',
                  phase === 'listening' ? 'bg-accent' : 'bg-primary',
                  phase === 'speaking' && 'animate-ping',
                )}
                style={
                  phase === 'listening'
                    ? { transform: `scale(${1.08 + recorder.audioLevel * 0.42})` }
                    : undefined
                }
              />
            )}
            <div
              className={cn(
                'relative z-10 flex size-28 items-center justify-center rounded-full border-2 shadow-lg transition-all duration-150',
                phase === 'listening' &&
                  'border-accent bg-accent text-accent-foreground shadow-accent/25',
                phase === 'speaking' &&
                  'border-primary bg-primary text-primary-foreground shadow-primary/25',
                (isBusyWithAI || phase === 'finishing') &&
                  'border-primary/30 bg-secondary text-primary',
                (phase === 'ready_to_speak' || phase === 'awaiting_playback') &&
                  'border-primary/40 bg-card text-primary',
              )}
              style={{ transform: `scale(${activeScale})` }}
            >
              {isBusyWithAI || phase === 'finishing' ? (
                <Loader2 className="size-9 animate-spin" />
              ) : phase === 'speaking' ? (
                <Volume2 className="size-10 animate-pulse" />
              ) : phase === 'awaiting_playback' ? (
                <Play className="size-10 translate-x-0.5" />
              ) : phase === 'listening' ? (
                <Mic className="size-10" />
              ) : (
                <Mic className="size-9" />
              )}
            </div>
          </div>

          {/* Turn Status */}
          <div className="max-w-md space-y-1.5">
            <p className="text-lg font-semibold text-primary">{orbStateLabel[phase]}</p>
            <p className="text-sm leading-relaxed text-muted-foreground">{orbSubLabel[phase]}</p>
          </div>

          {/* Live Microphone Meter + Silence Countdown Timer */}
          {phase === 'listening' && recorder.isRecording ? (
            <div className="w-full max-w-md space-y-3 rounded-2xl border border-border/80 bg-background/80 p-4 text-left">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span className="inline-flex items-center gap-2">
                  <span className="size-2 animate-pulse rounded-full bg-accent" />
                  {recorder.speechDetected ? 'Voz detectada' : 'Aguardando voce falar'}
                </span>
                <span className="font-mono">{formatElapsed(recorder.elapsedMs)}</span>
              </div>

              {/* Dynamic audio level bar */}
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-75"
                  style={{ width: `${Math.max(4, Math.round(recorder.audioLevel * 100))}%` }}
                />
              </div>

              {/* Silence auto-stop countdown */}
              {isSilenceCountingDown && recorder.silenceRemainingMs !== null ? (
                <div className="space-y-1.5 rounded-xl border border-accent/40 bg-accent/10 p-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-primary">
                    <span>Fim da resposta detectado</span>
                    <span className="font-mono text-sm">
                      {(recorder.silenceRemainingMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-75"
                      style={{ width: `${recorder.silenceProgress}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Enviando automaticamente ao zerar. Continue falando para cancelar o encerramento.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Primary Controls */}
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {phase === 'awaiting_playback' ? (
              <Button
                size="lg"
                className="h-12 rounded-full px-6"
                onClick={handleRepeatQuestion}
              >
                <Play className="size-4" />
                Ouvir pergunta
              </Button>
            ) : null}

            {phase === 'speaking' ? (
              <>
                <Button
                  size="lg"
                  className="h-12 rounded-full px-6"
                  onClick={() => void beginListening()}
                  disabled={modelMarkedDone}
                >
                  <Mic className="size-4" />
                  Responder agora
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  className="h-12 rounded-full px-5"
                  onClick={handleRepeatQuestion}
                >
                  <RotateCcw className="size-4" />
                  Repetir
                </Button>
              </>
            ) : null}

            {phase === 'listening' ? (
              <>
                <Button
                  size="lg"
                  className="h-12 rounded-full bg-accent px-6 text-accent-foreground hover:bg-accent/90"
                  onClick={recorder.stopRecording}
                >
                  <Square className="size-4 fill-current" />
                  Parar e enviar
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  className="h-12 rounded-full px-5"
                  onClick={() => {
                    recorder.cancelRecording()
                    setPhase('ready_to_speak')
                  }}
                >
                  <X className="size-4" />
                  Cancelar
                </Button>
              </>
            ) : null}

            {phase === 'ready_to_speak' && !modelMarkedDone ? (
              <>
                <Button
                  size="lg"
                  className="h-12 rounded-full px-6"
                  onClick={() => void beginListening()}
                >
                  <Mic className="size-4" />
                  Falar resposta
                </Button>
                {latestAssistantMessage ? (
                  <Button
                    size="lg"
                    variant="outline"
                    className="h-12 rounded-full px-5"
                    onClick={handleRepeatQuestion}
                  >
                    <RotateCcw className="size-4" />
                    Ouvir pergunta novamente
                  </Button>
                ) : null}
              </>
            ) : null}

            {modelMarkedDone && phase !== 'finishing' ? (
              <Button size="lg" className="h-12 rounded-full px-6" onClick={handleFinishClick}>
                <Check className="size-4" />
                Ver resultado agora
              </Button>
            ) : null}
          </div>

          {/* Last transcribed preview */}
          {lastTranscribed && phase === 'thinking' ? (
            <p className="max-w-md rounded-xl bg-muted/70 px-3.5 py-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Voce disse:</span> &ldquo;{lastTranscribed}&rdquo;
            </p>
          ) : null}

          {/* Errors & Notices */}
          {notice ? <p className="max-w-md text-xs text-muted-foreground">{notice}</p> : null}
          {recorder.micError ? (
            <p className="max-w-md text-xs text-destructive">{recorder.micError}</p>
          ) : null}
          {audioError ? <p className="max-w-md text-xs text-destructive">{audioError}</p> : null}
          {error ? (
            <p className="max-w-md text-xs text-destructive">
              {error.message || 'Nao foi possivel obter uma resposta do avaliador.'}
            </p>
          ) : null}
          {finishError ? (
            <p className="max-w-md text-xs text-destructive">{finishError}</p>
          ) : null}

          {/* Secondary Utility Bar */}
          <div className="flex w-full flex-wrap items-center justify-center gap-2 border-t border-border/60 pt-4 text-xs">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-full"
              onClick={() => setAutoTurns(previous => !previous)}
            >
              {autoTurns ? <Mic className="size-3.5" /> : <MicOff className="size-3.5" />}
              {autoTurns ? 'Deteccao automatica: Ligada' : 'Deteccao automatica: Manual'}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-full"
              onClick={() => setShowTranscript(previous => !previous)}
            >
              {showTranscript ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              {showTranscript
                ? 'Ocultar transcricao'
                : `Exibir transcricao (${visibleMessages.length})`}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-full"
              onClick={() => setShowTextFallback(previous => !previous)}
            >
              <Keyboard className="size-3.5" />
              {showTextFallback ? 'Ocultar teclado' : 'Responder por texto'}
            </Button>
          </div>
        </div>

        {/* Optional text fallback */}
        {showTextFallback && !modelMarkedDone ? (
          <form
            className="flex w-full gap-2"
            onSubmit={event => {
              event.preventDefault()
              const target = event.currentTarget.elements.namedItem(
                'oral_fallback_msg',
              ) as HTMLTextAreaElement | null
              const text = target?.value.trim() ?? ''
              if (!text) return
              stopAudioPlayback()
              recorder.cancelRecording()
              setLastTranscribed(text)
              setPhase('thinking')
              onSendMessage(text)
              if (target) target.value = ''
            }}
          >
            <Textarea
              name="oral_fallback_msg"
              rows={2}
              className="min-h-12 resize-none rounded-2xl bg-card shadow-sm"
              disabled={isBusyWithAI || finishing}
              placeholder="Caso prefira ou o microfone nao funcione, digite sua resposta aqui..."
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
              aria-label="Enviar resposta escrita"
              disabled={isBusyWithAI || finishing}
            >
              <Send className="size-4" />
            </Button>
          </form>
        ) : null}

        {/* Collapsible Transcript */}
        {showTranscript ? (
          <div className="w-full space-y-4 rounded-[1.25rem] border border-border/70 bg-card/70 p-4 sm:p-5">
            <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Transcricao da conversa
              </p>
              <Badge variant="outline">{visibleMessages.length} falas</Badge>
            </div>
            {visibleMessages.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                A transcricao aparecera aqui conforme a conversa avancar.
              </p>
            ) : (
              <div className="max-h-80 space-y-4 overflow-y-auto pr-1">
                {visibleMessages.map(message => (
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
              </div>
            )}
          </div>
        ) : null}
      </section>
    </main>
  )
}
