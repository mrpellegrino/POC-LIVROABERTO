import type { RubricaCriterio } from '@/lib/types'
import { loadAndRenderPrompt } from '@/prompts/loader'
import { getRubricaCriterionGuide, getRubricaScoreGuide } from '@/prompts/rubrica'

const DEFAULT_BOOK_CONTEXT = 'Contexto do livro nao disponivel nesta avaliacao.'

export function buildEvaluateCriterionPrompt(params: {
  criterio: Pick<RubricaCriterio, 'chave' | 'label' | 'peso'>
  transcript: string
  bookContext: string
}): string {
  return loadAndRenderPrompt('diagnostico/avaliar-criterio.md', {
    criterioChave: params.criterio.chave,
    criterioLabel: params.criterio.label,
    criterioPeso: params.criterio.peso,
    criterioOrientacao: getRubricaCriterionGuide(params.criterio.chave, params.criterio.label),
    scoreGuide: getRubricaScoreGuide(),
    bookContext: params.bookContext || DEFAULT_BOOK_CONTEXT,
    transcript: params.transcript,
  })
}

export function buildResumoDiagnosticoPrompt(params: {
  scoreTotal: number
  criteriaSummary: string
  improvementSummary: string
  reviewAnchors: string[]
  bookContext: string
  transcript: string
}): string {
  const formattedAnchors = params.reviewAnchors.map(anchor => `- ${anchor}`).join('\n')

  return loadAndRenderPrompt('diagnostico/resumo-parecer.md', {
    scoreTotal: params.scoreTotal,
    criteriaSummary: params.criteriaSummary,
    improvementSummary: params.improvementSummary,
    reviewAnchors: formattedAnchors,
    bookContext: params.bookContext || DEFAULT_BOOK_CONTEXT,
    transcript: params.transcript,
  })
}
