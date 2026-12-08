export type EvaluationMode = 'escrita' | 'oral'

export type Book = {
  id: string
  titulo: string
  storage_path: string | null
  indexado_em: string | null
  index_status?: 'idle' | 'processing' | 'completed' | 'failed'
  index_progress?: number
  index_message?: string | null
  index_error?: string | null
  index_started_at?: string | null
  index_finished_at?: string | null
  indexed_chunks?: number
}

export type Session = {
  id: string
  aluno_nome: string
  book_id: string
  iniciado_em: string
  encerrado_em: string | null
}

export type RubricaCriterio = {
  id: string
  chave: string
  label: string
  peso: number
  ordem: number
}

export type ScorePorCriterio = {
  score: number
  evidencias: string[]
  analise?: string
}

export type ImprovementArea = {
  chave: string
  label: string
  score: number
  peso: number
  orientacao: string
  analise?: string
}

export type StudyTip = {
  criterio: string
  episodio: string
  nao_entendeu: string
  o_que_rever: string
  como_rever: string
}

export type Diagnostico = {
  id: string
  session_id: string
  score_total: number
  score_por_criterio: Record<string, ScorePorCriterio>
  parecer: string
  evidencias: Record<string, string[]>
  dicas_revisao?: StudyTip[]
  baixa_confianca: boolean
  created_at: string
}
