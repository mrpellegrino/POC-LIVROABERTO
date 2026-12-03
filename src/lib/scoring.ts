import type { ImprovementArea, RubricaCriterio, ScorePorCriterio } from '@/lib/types'

function clampScore(score: number): number {
  if (Number.isNaN(score)) return 0
  return Math.min(10, Math.max(0, score))
}

export function calculateScoreTotal(
  criterios: Array<Pick<RubricaCriterio, 'chave' | 'peso'>>,
  scorePorCriterio: Record<string, ScorePorCriterio>,
): number {
  if (!criterios.length) return 0

  const totalWeight = criterios.reduce((acc, criterio) => acc + Number(criterio.peso), 0)
  if (totalWeight <= 0) return 0

  const weightedSum = criterios.reduce((acc, criterio) => {
    const score = clampScore(scorePorCriterio[criterio.chave]?.score ?? 0)
    return acc + score * (Number(criterio.peso) / totalWeight)
  }, 0)

  return Number(weightedSum.toFixed(2))
}

const IMPROVEMENT_GUIDANCE: Record<string, string> = {
  factual:
    'Reforce a lembranca de eventos centrais, personagens e objetos do enredo com exemplos diretos do livro.',
  personagens:
    'Aprofunde motivacoes, conflitos e transformacoes dos personagens, explicando por que eles agem como agem.',
  interpretacao:
    'Va alem do literal e explicite o sentido dos acontecimentos, simbolos e escolhas narrativas.',
  consistencia:
    'Mantenha a linha de raciocinio ao longo das respostas e evite contradições entre uma fala e outra.',
  especificidade:
    'Traga mais detalhes concretos de cenas, falas e situacoes para sustentar melhor suas respostas.',
}

export function buildImprovementAreas(
  criterios: RubricaCriterio[],
  scorePorCriterio: Record<string, ScorePorCriterio>,
  limit = 3,
): ImprovementArea[] {
  return criterios
    .map(criterio => {
      const score = scorePorCriterio[criterio.chave]?.score ?? 0
      return {
        chave: criterio.chave,
        label: criterio.label,
        score,
        peso: criterio.peso,
        orientacao: IMPROVEMENT_GUIDANCE[criterio.chave] ?? criterio.label,
        analise: scorePorCriterio[criterio.chave]?.analise,
      }
    })
    .sort((a, b) => a.score - b.score || b.peso - a.peso)
    .slice(0, limit)
}
