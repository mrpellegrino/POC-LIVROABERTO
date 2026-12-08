'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type RecordingCompleteMeta = {
  speechDetected: boolean
  durationMs: number
  mimeType: string
  stoppedBySilence: boolean
}

export type UseVoiceRecorderOptions = {
  autoStopOnSilence: boolean
  silenceTimeoutMs?: number
  speechThreshold?: number
  minSpeechMs?: number
  onRecordingComplete: (blob: Blob, meta: RecordingCompleteMeta) => void
}

function pickSupportedMimeType(): string {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return ''
  }

  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ]

  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate
    }
  }

  return ''
}

export function useVoiceRecorder({
  autoStopOnSilence,
  silenceTimeoutMs = 3000,
  speechThreshold = 0.024,
  minSpeechMs = 250,
  onRecordingComplete,
}: UseVoiceRecorderOptions) {
  const [isRecording, setIsRecording] = useState(false)
  const [speechDetected, setSpeechDetected] = useState(false)
  const [audioLevel, setAudioLevel] = useState(0)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [silenceRemainingMs, setSilenceRemainingMs] = useState<number | null>(null)
  const [micError, setMicError] = useState<string | null>(null)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const monitorIntervalRef = useRef<number | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startedAtRef = useRef<number>(0)
  const speechAccumulatedMsRef = useRef<number>(0)
  const speechDetectedRef = useRef<boolean>(false)
  const silenceStartedAtRef = useRef<number | null>(null)
  const cancelRequestedRef = useRef<boolean>(false)
  const stoppedBySilenceRef = useRef<boolean>(false)
  const mimeTypeRef = useRef<string>('audio/webm')

  const autoStopRef = useRef(autoStopOnSilence)
  autoStopRef.current = autoStopOnSilence

  const onCompleteRef = useRef(onRecordingComplete)
  onCompleteRef.current = onRecordingComplete

  const cleanupAudioResources = useCallback(() => {
    if (monitorIntervalRef.current !== null) {
      window.clearInterval(monitorIntervalRef.current)
      monitorIntervalRef.current = null
    }

    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => undefined)
      audioContextRef.current = null
    }
    analyserRef.current = null

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }

    setIsRecording(false)
    setAudioLevel(0)
    setSilenceRemainingMs(null)
    setSpeechDetected(false)
    setElapsedMs(0)
  }, [])

  const stopRecordingInternal = useCallback((stoppedBySilence: boolean) => {
    const recorder = mediaRecorderRef.current
    if (!recorder || recorder.state === 'inactive') {
      cleanupAudioResources()
      return
    }

    stoppedBySilenceRef.current = stoppedBySilence
    cancelRequestedRef.current = false
    recorder.stop()
  }, [cleanupAudioResources])

  const stopRecording = useCallback(() => {
    stopRecordingInternal(false)
  }, [stopRecordingInternal])

  const cancelRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current
    cancelRequestedRef.current = true
    stoppedBySilenceRef.current = false

    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    } else {
      cleanupAudioResources()
    }
  }, [cleanupAudioResources])

  const startRecording = useCallback(async (): Promise<boolean> => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      return true
    }

    setMicError(null)

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setMicError('Seu navegador nao suporta gravacao de audio pelo microfone.')
      return false
    }

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setMicError(
          'Permissao de microfone negada. Libere o acesso ao microfone no navegador ou use a resposta escrita.',
        )
      } else if (name === 'NotFoundError') {
        setMicError('Nenhum microfone foi encontrado neste dispositivo.')
      } else {
        setMicError('Nao foi possivel acessar o microfone agora.')
      }
      return false
    }

    streamRef.current = stream
    chunksRef.current = []
    startedAtRef.current = Date.now()
    speechAccumulatedMsRef.current = 0
    speechDetectedRef.current = false
    silenceStartedAtRef.current = null
    cancelRequestedRef.current = false
    stoppedBySilenceRef.current = false

    const supportedMimeType = pickSupportedMimeType()
    const recorder = supportedMimeType
      ? new MediaRecorder(stream, { mimeType: supportedMimeType })
      : new MediaRecorder(stream)

    mimeTypeRef.current = recorder.mimeType || supportedMimeType || 'audio/webm'
    mediaRecorderRef.current = recorder

    recorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data)
      }
    }

    recorder.onstop = () => {
      const wasCancelled = cancelRequestedRef.current
      const hadSpeech = speechDetectedRef.current
      const stoppedBySilence = stoppedBySilenceRef.current
      const durationMs = Date.now() - startedAtRef.current
      const recordedType = mimeTypeRef.current
      const recordedChunks = [...chunksRef.current]

      mediaRecorderRef.current = null
      chunksRef.current = []
      cleanupAudioResources()

      if (wasCancelled) return

      const blob = new Blob(recordedChunks, { type: recordedType })
      onCompleteRef.current(blob, {
        speechDetected: hadSpeech,
        durationMs,
        mimeType: recordedType,
        stoppedBySilence,
      })
    }

    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

    if (AudioContextCtor) {
      try {
        const audioContext = new AudioContextCtor()
        const source = audioContext.createMediaStreamSource(stream)
        const analyser = audioContext.createAnalyser()
        analyser.fftSize = 2048
        source.connect(analyser)

        audioContextRef.current = audioContext
        analyserRef.current = analyser

        const buffer = new Float32Array(analyser.fftSize)
        const tickMs = 60

        monitorIntervalRef.current = window.setInterval(() => {
          const currentAnalyser = analyserRef.current
          if (!currentAnalyser) return

          currentAnalyser.getFloatTimeDomainData(buffer)
          let sumSquares = 0
          for (let index = 0; index < buffer.length; index += 1) {
            sumSquares += buffer[index] * buffer[index]
          }
          const rms = Math.sqrt(sumSquares / buffer.length)
          const normalizedLevel = Math.min(1, rms / 0.14)
          setAudioLevel(normalizedLevel)
          setElapsedMs(Date.now() - startedAtRef.current)

          if (rms >= speechThreshold) {
            speechAccumulatedMsRef.current += tickMs
            if (!speechDetectedRef.current && speechAccumulatedMsRef.current >= minSpeechMs) {
              speechDetectedRef.current = true
              setSpeechDetected(true)
            }
            if (silenceStartedAtRef.current !== null) {
              silenceStartedAtRef.current = null
              setSilenceRemainingMs(null)
            }
            return
          }

          if (speechDetectedRef.current && autoStopRef.current) {
            const now = Date.now()
            if (silenceStartedAtRef.current === null) {
              silenceStartedAtRef.current = now
            }
            const silentForMs = now - silenceStartedAtRef.current
            const remaining = Math.max(0, silenceTimeoutMs - silentForMs)
            setSilenceRemainingMs(remaining)

            if (remaining <= 0) {
              stopRecordingInternal(true)
            }
          } else if (silenceStartedAtRef.current !== null) {
            silenceStartedAtRef.current = null
            setSilenceRemainingMs(null)
          }
        }, tickMs)
      } catch {
        // Fallback: gravação manual continua funcionando mesmo sem AudioContext
      }
    }

    recorder.start(250)
    setIsRecording(true)
    setSpeechDetected(false)
    setSilenceRemainingMs(null)
    setElapsedMs(0)
    return true
  }, [cleanupAudioResources, minSpeechMs, silenceTimeoutMs, speechThreshold, stopRecordingInternal])

  useEffect(() => {
    return () => {
      cancelRequestedRef.current = true
      const recorder = mediaRecorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop()
      }
      cleanupAudioResources()
    }
  }, [cleanupAudioResources])

  const silenceProgress =
    silenceRemainingMs === null
      ? 0
      : Math.max(0, Math.min(100, (silenceRemainingMs / silenceTimeoutMs) * 100))

  return {
    isRecording,
    speechDetected,
    audioLevel,
    elapsedMs,
    silenceRemainingMs,
    silenceTimeoutMs,
    silenceProgress,
    micError,
    startRecording,
    stopRecording,
    cancelRecording,
  }
}
