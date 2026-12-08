import { afterEach, describe, expect, it } from 'vitest'
import {
  buildChatRetrievalQueryPrompt,
  buildChatSystemPrompt,
  buildEvaluateCriterionPrompt,
  buildResumoDiagnosticoPrompt,
  clearPromptCache,
  getChatInitialMessage,
  getImprovementGuidanceMap,
  getRubricaCriterionGuide,
  getRubricaEvaluationGuides,
  getRubricaScoreGuide,
  loadPromptFile,
  parseMarkdownSections,
  renderPromptTemplate,
} from '@/prompts'

afterEach(() => {
  clearPromptCache()
})

describe('prompts loader', () => {
  it('blocks path traversal outside prompts directory', () => {
    expect(() => loadPromptFile('../package.json')).toThrow('Caminho de prompt invalido')
  })

  it('interpolates variables without interpreting special replacement tokens', () => {
    const rendered = renderPromptTemplate('Trecho: {{texto}} | Valor: {{valor}}', {
      texto: 'Bilbo achou $& e $1 moedas',
      valor: 10,
    })

    expect(rendered).toBe('Trecho: Bilbo achou $& e $1 moedas | Valor: 10')
  })

  it('throws when a template variable is missing', () => {
    expect(() => renderPromptTemplate('Ola {{nome}}', {})).toThrow('Variavel de prompt ausente')
  })

  it('parses markdown level-2 sections into key/value map', () => {
    const sections = parseMarkdownSections(`# Titulo
Introducao ignorada

## factual
Texto factual.

## personagens
Texto de personagens.`)

    expect(sections).toEqual({
      factual: 'Texto factual.',
      personagens: 'Texto de personagens.',
    })
  })
})

describe('chat prompts', () => {
  it('builds system prompt from markdown template with fallback context', () => {
    const prompt = buildChatSystemPrompt('O Hobbit', 'Maria', '')

    expect(prompt).toContain('Voce e um avaliador de leitura para o livro "O Hobbit".')
    expect(prompt).toContain('cumprimente o aluno pelo nome: "Maria"')
    expect(prompt).toContain('Contexto nao disponivel')
    expect(prompt).not.toContain('ORIENTACOES PARA AVALIACAO ORAL')
    expect(prompt).not.toMatch(/\{\{.+?\}\}/)
  })

  it('appends oral guidance when evaluation mode is oral', () => {
    const prompt = buildChatSystemPrompt('O Hobbit', 'Maria', '[Trecho 1]\nBilbo.', 'oral')

    expect(prompt).toContain('ORIENTACOES PARA AVALIACAO ORAL:')
    expect(prompt).toContain('transcricao automatica de audio')
    expect(prompt).not.toMatch(/\{\{.+?\}\}/)
  })

  it('loads initial chat trigger message', () => {
    expect(getChatInitialMessage()).toBe('Inicie a avaliacao agora.')
  })

  it('builds retrieval queries for initial turn and turns with history', () => {
    const initialQuery = buildChatRetrievalQueryPrompt({
      bookTitulo: 'O Hobbit',
      latestUserText: '',
      recentTranscript: '',
    })
    expect(initialQuery).toContain('Livro: O Hobbit')
    expect(initialQuery).toContain('Recupere uma cena concreta do livro')
    expect(initialQuery).not.toMatch(/\{\{.+?\}\}/)

    const historyQuery = buildChatRetrievalQueryPrompt({
      bookTitulo: 'O Hobbit',
      latestUserText: 'Bilbo encontrou o anel.',
      recentTranscript: 'Avaliador: O que aconteceu?\nAluno: Bilbo encontrou o anel.',
    })
    expect(historyQuery).toContain('Ultima resposta do aluno: Bilbo encontrou o anel.')
    expect(historyQuery).toContain('Historico recente da avaliacao:')
    expect(historyQuery).not.toMatch(/\{\{.+?\}\}/)
  })
})

describe('diagnostico and rubrica prompts', () => {
  it('loads rubric criteria guides, score guide, and improvement guidance from markdown files', () => {
    const guides = getRubricaEvaluationGuides()
    const improvements = getImprovementGuidanceMap()
    const scoreGuide = getRubricaScoreGuide()

    for (const key of ['factual', 'personagens', 'interpretacao', 'consistencia', 'especificidade']) {
      expect(guides[key]).toBeTruthy()
      expect(improvements[key]).toBeTruthy()
    }

    expect(scoreGuide).toContain('Use esta escala com rigor:')
    expect(getRubricaCriterionGuide('desconhecido', 'Fallback')).toBe('Fallback')
  })

  it('builds criterion evaluation prompt without unresolved placeholders', () => {
    const prompt = buildEvaluateCriterionPrompt({
      criterio: {
        chave: 'factual',
        label: 'Conhecimento factual do enredo',
        peso: 30,
      },
      transcript: '1. Avaliador: Onde Bilbo morava?\n2. Aluno: No Bolsao.',
      bookContext: '[Trecho 1]\nBilbo vivia em um buraco no chao.',
    })

    expect(prompt).toContain('- Chave: factual')
    expect(prompt).toContain('- Peso: 30%')
    expect(prompt).toContain('Use esta escala com rigor:')
    expect(prompt).toContain('Bilbo vivia em um buraco no chao.')
    expect(prompt).not.toMatch(/\{\{.+?\}\}/)
  })

  it('builds resumo diagnostico prompt without unresolved placeholders', () => {
    const prompt = buildResumoDiagnosticoPrompt({
      scoreTotal: 7.5,
      criteriaSummary: '- Conhecimento factual: nota 8/10.',
      improvementSummary: '- Interpretacao: aprofundar temas.',
      reviewAnchors: ['o encontro com Gollum nas cavernas'],
      bookContext: '[Trecho 1]\nBilbo e Gollum jogam adivinhas.',
      transcript: '1. Aluno: Bilbo venceu Gollum nas adivinhas.',
    })

    expect(prompt).toContain('Score total: 7.5/10')
    expect(prompt).toContain('- o encontro com Gollum nas cavernas')
    expect(prompt).toContain('Bilbo e Gollum jogam adivinhas.')
    expect(prompt).not.toMatch(/\{\{.+?\}\}/)
  })
})
