import { loadPromptFile, parseMarkdownSections } from '@/prompts/loader'

export function getRubricaScoreGuide(): string {
  return loadPromptFile('diagnostico/rubrica/escala-pontuacao.md')
}

export function getRubricaEvaluationGuides(): Record<string, string> {
  const markdown = loadPromptFile('diagnostico/rubrica/criterios-avaliacao.md')
  return parseMarkdownSections(markdown)
}

export function getRubricaCriterionGuide(chave: string, fallbackLabel: string): string {
  const guides = getRubricaEvaluationGuides()
  return guides[chave] ?? fallbackLabel
}

export function getImprovementGuidanceMap(): Record<string, string> {
  const markdown = loadPromptFile('diagnostico/rubrica/orientacoes-melhoria.md')
  return parseMarkdownSections(markdown)
}
