import { describe, expect, it } from 'vitest'
import { calculateScoreTotal } from '@/lib/scoring'
import type { ScorePorCriterio } from '@/lib/types'

describe('calculateScoreTotal', () => {
  it('computes weighted average correctly', () => {
    const criterios = [
      { chave: 'factual', peso: 60 },
      { chave: 'interpretacao', peso: 40 },
    ]

    const scores: Record<string, ScorePorCriterio> = {
      factual: { score: 8, evidencias: [] },
      interpretacao: { score: 5, evidencias: [] },
    }

    expect(calculateScoreTotal(criterios, scores)).toBe(6.8)
  })

  it('handles missing criteria scores as zero', () => {
    const criterios = [
      { chave: 'factual', peso: 50 },
      { chave: 'interpretacao', peso: 50 },
    ]

    const scores: Record<string, ScorePorCriterio> = {
      factual: { score: 10, evidencias: [] },
    }

    expect(calculateScoreTotal(criterios, scores)).toBe(5)
  })

  it('clamps invalid values between 0 and 10', () => {
    const criterios = [
      { chave: 'factual', peso: 50 },
      { chave: 'interpretacao', peso: 50 },
    ]

    const scores: Record<string, ScorePorCriterio> = {
      factual: { score: 20, evidencias: [] },
      interpretacao: { score: -4, evidencias: [] },
    }

    expect(calculateScoreTotal(criterios, scores)).toBe(5)
  })
})
