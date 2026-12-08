import type { EvaluationMode } from '@/lib/types'
import { loadAndRenderPrompt, loadPromptFile } from '@/prompts/loader'

const DEFAULT_CHAT_CONTEXT =
  'Contexto nao disponivel; faca apenas perguntas gerais e nao introduza detalhes factuais novos.'

export function buildChatSystemPrompt(
  bookTitulo: string,
  alunoNome: string,
  context: string,
  mode: EvaluationMode = 'escrita',
): string {
  const basePrompt = loadAndRenderPrompt('chat/avaliador-system.md', {
    bookTitulo,
    alunoNome,
    context: context || DEFAULT_CHAT_CONTEXT,
  })

  if (mode !== 'oral') {
    return basePrompt
  }

  const oralGuidance = loadPromptFile('chat/orientacao-oral.md')
  return `${basePrompt}\n\n${oralGuidance}`
}

export function getChatInitialMessage(): string {
  return loadPromptFile('chat/mensagem-inicial.md')
}

export function buildChatRetrievalQueryPrompt(params: {
  bookTitulo: string
  latestUserText: string
  recentTranscript: string
}): string {
  if (params.recentTranscript) {
    return loadAndRenderPrompt('chat/retrieval-com-historico.md', {
      bookTitulo: params.bookTitulo,
      latestUserText: params.latestUserText || 'sem resposta textual',
      recentTranscript: params.recentTranscript,
    })
  }

  return loadAndRenderPrompt('chat/retrieval-inicial.md', {
    bookTitulo: params.bookTitulo,
  })
}
