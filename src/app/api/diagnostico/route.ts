import { NextResponse } from 'next/server'
import { generateObject } from 'ai'
import { z } from 'zod'
import { buildImprovementAreas, calculateScoreTotal } from '@/lib/scoring'
import { formatAIErrorMessage, getChatModel, isAIRateLimitError, retrieveContext } from '@/lib/rag'
import { sql } from '@/lib/db'
import type { RubricaCriterio, ScorePorCriterio, StudyTip } from '@/lib/types'

const bodySchema = z.object({
  sessionId: z.string().uuid(),
})

const criterioAvaliacaoSchema = z.object({
  score: z.number().min(0).max(10),
  evidencias: z.array(z.string()).min(1).max(3),
  analise: z.string().min(20),
})


const dicaRevisaoSchema = z.object({
  criterio: z.string().min(3),
  episodio: z.string().min(8),
  nao_entendeu: z.string().min(12),
  o_que_rever: z.string().min(12),
  como_rever: z.string().min(12),
})

const resumoDiagnosticoSchema = z.object({
  parecer: z.string().min(40),
  dicas_revisao: z.array(dicaRevisaoSchema).min(2).max(4),
})

const RUBRICA_GUIDE: Record<string, string> = {
  factual:
    'Verifique lembranca correta de eventos, locais, objetos e acontecimentos do enredo. Desconte respostas guiadas por pistas muito explicitas do avaliador.',
  personagens:
    'Avalie compreensao de personagens, papeis, motivacoes, conflitos e transformacoes. Considere se o aluno explica por que os personagens agem como agem.',
  interpretacao:
    'Avalie leitura interpretativa: temas, simbolos, desenvolvimento do protagonista, sentido dos acontecimentos e inferencias alem do literal.',
  consistencia:
    'Avalie se o aluno se contradiz, se corrige, se mantem uma linha coerente e se sustenta respostas ao longo da conversa.',
  especificidade:
    'Avalie riqueza de detalhes, exemplos concretos, referencias a cenas, objetos, falas, estrategias ou passagens do livro.',
}

const SCORE_GUIDE = `Use esta escala com rigor:
- 0 a 2: quase nenhuma evidencia do criterio ou respostas predominantemente erradas
- 3 a 4: evidencia fraca, superficial ou muito dependente de pistas
- 5 a 6: evidencia parcial, com acertos relevantes e algumas lacunas
- 7 a 8: evidencia boa e consistente, com poucos erros
- 9 a 10: dominio forte, preciso e bem sustentado

Nao use a mesma nota em todos os criterios por conveniencia.
Nao zere um criterio se houver evidencia real, mesmo parcial.
Considere apenas o que o aluno demonstrou nas proprias respostas. Se o aluno acertou so depois de uma dica quase pronta, reduza a nota.`

const REVIEW_ANCHORS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /gollum|golum/i, label: 'o encontro com Gollum nas cavernas' },
  { pattern: /smaug/i, label: 'o confronto de Bilbo com Smaug' },
  { pattern: /pedra arken|arkenstone/i, label: 'a Pedra Arken e a decisao sobre o tesouro' },
  { pattern: /bard/i, label: 'a entrega da Pedra Arken a Bard' },
  { pattern: /batalha dos cinco exercitos|cinco exercitos/i, label: 'a Batalha dos Cinco Exercitos' },
  { pattern: /t[uû]k|aventureir/i, label: 'o despertar do lado Tuk de Bilbo' },
]

const FALLBACK_TIP_GUIDE: Record<
  string,
  { episodio: string; o_que_rever: string; como_rever: string }
> = {
  factual: {
    episodio: 'a passagem em que Bilbo encontra Gollum e a parte final com Smaug e Bard',
    o_que_rever: 'quem e quem na narrativa, o que cada personagem faz e quais eventos marcam o enredo',
    como_rever:
      'releia esses trechos e faça uma lista curta de personagens, eventos e consequencias em ordem',
  },
  personagens: {
    episodio: 'os trechos sobre Bilbo, Gollum, Smaug e Thorin ao longo da jornada',
    o_que_rever: 'as motivacoes, mudancas e conflitos de cada personagem, principalmente de Bilbo',
    como_rever:
      'explique em voz alta por que cada personagem age daquela forma e dê um exemplo do livro',
  },
  interpretacao: {
    episodio: 'as cenas de amadurecimento de Bilbo, a Pedra Arken e a Batalha dos Cinco Exercitos',
    o_que_rever: 'o sentido da jornada, os simbolos e o que os acontecimentos dizem sobre Bilbo',
    como_rever:
      'releia o trecho e escreva, em duas frases, o que aconteceu e o que isso significa',
  },
  consistencia: {
    episodio: 'as respostas em que o aluno explica a jornada de Bilbo e corrige suas proprias lembrancas',
    o_que_rever: 'como manter a mesma linha de raciocinio sem trocar personagens ou eventos',
    como_rever:
      'releia suas respostas e marque qualquer contradicao ou troca de nomes antes de responder de novo',
  },
  especificidade: {
    episodio: 'os trechos sobre Gollum, Smaug, Bard e a Batalha dos Cinco Exercitos',
    o_que_rever: 'os detalhes concretos de cada cena, quem participa e o que muda em cada momento',
    como_rever:
      'reconte o episodio com detalhes de cena, fala e acao, sem ficar so na ideia geral',
  },
}

function extractReviewAnchors(transcript: string) {
  return REVIEW_ANCHORS.filter(anchor => anchor.pattern.test(transcript)).map(anchor => anchor.label)
}

type TranscriptMessage = {
  role: 'user' | 'assistant'
  conteudo: string
}

function fallbackDiagnostico(
  criterios: RubricaCriterio[],
  respostas: string[],
): {
  score_por_criterio: Record<string, ScorePorCriterio>
  parecer: string
  baixa_confianca: boolean
} {
  const defaultEvidence = respostas.slice(0, 2)
  const score_por_criterio: Record<string, ScorePorCriterio> = {}
  const baselineScore =
    respostas.length >= 8
      ? 6
      : respostas.length >= 4
        ? 5
        : 4

  for (const criterio of criterios) {
    score_por_criterio[criterio.chave] = {
      score: baselineScore,
      evidencias: defaultEvidence,
      analise:
        'Criterio avaliado em modo de contingencia. Ha evidencias parciais nas respostas, mas a nota precisa de revisao docente.',
    }
  }

  return {
    score_por_criterio,
    parecer:
      'Diagnostico gerado em modo de contingencia. Recomenda-se revisao docente antes de tomada de decisao pedagogica.',
    baixa_confianca: true,
  }
}

function normalizeKey(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function normalizeScores(
  criterios: RubricaCriterio[],
  rawScores: Record<string, { score: number; evidencias: string[]; analise?: string }>,
  respostas: string[],
): Record<string, ScorePorCriterio> {
  const normalized: Record<string, ScorePorCriterio> = {}
  const byNormalizedKey = Object.fromEntries(
    Object.entries(rawScores).map(([key, value]) => [normalizeKey(key), value]),
  )

  for (const criterio of criterios) {
    const existing =
      rawScores[criterio.chave] ??
      byNormalizedKey[normalizeKey(criterio.chave)] ??
      byNormalizedKey[normalizeKey(criterio.label)]
    const evidencias = (existing?.evidencias ?? []).filter(Boolean).slice(0, 3)
    normalized[criterio.chave] = {
      score: Math.min(10, Math.max(0, existing?.score ?? 0)),
      evidencias: evidencias.length > 0 ? evidencias : respostas.slice(0, 2),
      analise: existing?.analise?.trim(),
    }
  }

  return normalized
}

function isLikelyInvalidZeroResult(
  criterios: RubricaCriterio[],
  scorePorCriterio: Record<string, ScorePorCriterio>,
  respostas: string[],
) {
  if (respostas.length < 4) return false
  if (!criterios.length) return false

  const criterionScores = criterios.map(criterio => scorePorCriterio[criterio.chave]?.score ?? 0)
  return criterionScores.every(score => score <= 0)
}

function buildConversationTranscript(messages: TranscriptMessage[]) {
  return messages
    .map((message, index) => {
      const speaker = message.role === 'assistant' ? 'Avaliador' : 'Aluno'
      return `${index + 1}. ${speaker}: ${message.conteudo}`
    })
    .join('\n')
}

function buildDiagnosticRetrievalQuery(respostas: string[], transcript: string) {
  const recentAnswers = respostas.slice(-8).join('\n')
  const source = recentAnswers || transcript
  return source.slice(-4000)
}

function buildFallbackStudyTips(
  improvementAreas: ReturnType<typeof buildImprovementAreas>,
  transcript: string,
): StudyTip[] {
  const anchors = extractReviewAnchors(transcript)

  return improvementAreas.map((area, index) => {
    const tipGuide = FALLBACK_TIP_GUIDE[area.chave] ?? FALLBACK_TIP_GUIDE.factual
    return {
      criterio: area.label,
      episodio: anchors[index] ?? anchors[0] ?? tipGuide.episodio,
      nao_entendeu:
        area.analise?.replace(/^O aluno demonstrou /, '').replace(/^O aluno /, '') ??
        'Esse ponto precisa ser revisto com mais calma porque ainda nao apareceu com seguranca nas respostas.',
      o_que_rever: tipGuide.o_que_rever,
      como_rever: tipGuide.como_rever,
    }
  })
}

async function evaluateCriterion(
  criterio: RubricaCriterio,
  transcript: string,
  respostas: string[],
  bookContext: string,
): Promise<ScorePorCriterio> {
  const fallbackEvidence = respostas.slice(0, 2)

  try {
    const { object } = await generateObject({
      model: getChatModel(),
      schema: criterioAvaliacaoSchema,
      maxRetries: 0,
      prompt: `Voce e um avaliador pedagogico rigoroso.

Avalie APENAS este criterio da leitura:
- Chave: ${criterio.chave}
- Nome: ${criterio.label}
- Peso: ${criterio.peso}%
- Orientacao: ${RUBRICA_GUIDE[criterio.chave] ?? criterio.label}

${SCORE_GUIDE}

CONTEXTO DO LIVRO RECUPERADO POR EMBEDDING:
${bookContext || 'Contexto do livro nao disponivel nesta avaliacao.'}

TRANSCRICAO DA AVALIACAO:
${transcript}

Retorne:
- score: nota de 0 a 10 para ESTE criterio
- evidencias: 1 a 3 trechos curtos do aluno que sustentam a nota
- analise: 2 a 4 frases explicando acertos, lacunas e por que a nota faz sentido

Se o aluno mostrar dominio parcial, use nota intermediaria.
Se o aluno demonstrar boa compreensao com algumas falhas, use 6, 7 ou 8 conforme o caso.
Use o contexto do livro como referencia factual, mas avalie apenas o que o aluno demonstrou na transcricao.
Nao copie o parecer geral. Seja especifico deste criterio.`,
    })

    return {
      score: Math.min(10, Math.max(0, object.score)),
      evidencias: object.evidencias.filter(Boolean).slice(0, 3),
      analise: object.analise.trim(),
    }
  } catch (error) {
    if (isAIRateLimitError(error)) throw error

    return {
      score: respostas.length >= 8 ? 6 : respostas.length >= 4 ? 5 : 4,
      evidencias: fallbackEvidence,
      analise:
        'Nao foi possivel concluir a avaliacao automatica deste criterio com seguranca. Revisao docente recomendada.',
    }
  }
}

async function generateResumoDiagnostico(
  criterios: RubricaCriterio[],
  scorePorCriterio: Record<string, ScorePorCriterio>,
  transcript: string,
  scoreTotal: number,
  bookContext: string,
) {
  const improvementAreas = buildImprovementAreas(criterios, scorePorCriterio)
  const criteriaSummary = criterios
    .map(criterio => {
      const item = scorePorCriterio[criterio.chave]
      return `- ${criterio.label}: nota ${item?.score ?? 0}/10. Analise: ${item?.analise ?? 'Sem analise.'}`
    })
    .join('\n')
  const improvementSummary = improvementAreas
    .map(area => `- ${area.label}: ${area.orientacao}`)
    .join('\n')
  const reviewAnchors = extractReviewAnchors(transcript)

  try {
    const { object } = await generateObject({
      model: getChatModel(),
      schema: resumoDiagnosticoSchema,
      maxRetries: 0,
      prompt: `Escreva um parecer docente honesto e objetivo sobre uma avaliacao de leitura e gere dicas de revisao realmente uteis.

Regras:
- sintetize pontos fortes reais
- destaque lacunas reais sem exagero
- explique o desempenho geral com base nas rubricas
- nao diga que o aluno foi excelente se houver criterios medianos
- nao diga que foi ruim se as respostas mostram boa leitura
- as dicas precisam ser concretas, com cenas, eventos ou trechos do livro para rever
- nao repita a mesma ideia em varias dicas
- nao use frases genericas como "melhorar interpretacao" sem dizer o que revisar
- se houver confusao entre personagens ou eventos, diga isso de forma direta
- use o contexto recuperado do livro para ancorar as dicas de revisao
- tom profissional, claro e pedagogico

Score total: ${scoreTotal}/10

RUBRICAS:
${criteriaSummary}

PONTOS DE MELHORIA PRIORITARIOS:
${improvementSummary}

EVENTOS OU TRECHOS PARA REVISAO:
${reviewAnchors.map(anchor => `- ${anchor}`).join('\n')}

CONTEXTO DO LIVRO RECUPERADO POR EMBEDDING:
${bookContext || 'Contexto do livro nao disponivel nesta avaliacao.'}

TRANSCRICAO:
${transcript}`,
    })

    return {
      parecer: object.parecer.trim(),
      dicasRevisao: object.dicas_revisao.filter(Boolean).slice(0, 4),
    }
  } catch (error) {
    if (isAIRateLimitError(error)) throw error

    return {
      parecer: `O aluno apresentou desempenho geral de ${scoreTotal.toFixed(1)}/10. O diagnostico foi construido a partir das respostas do aluno ao longo da conversa e deve orientar uma devolutiva pedagogica focada nos pontos em que ainda faltam detalhes ou seguranca.`,
      dicasRevisao: buildFallbackStudyTips(improvementAreas, transcript),
    }
  }
}

export async function POST(request: Request) {
  try {
    const parsed = bodySchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: 'sessionId invalido.' }, { status: 400 })
    }

    const { sessionId } = parsed.data

    const [sessionData, criterios, conversationMessages] = await Promise.all([
      sql`SELECT s.id, s.aluno_nome, s.book_id, b.titulo as "books.titulo" FROM sessions s JOIN books b ON s.book_id = b.id WHERE s.id = ${sessionId}`,
      sql`SELECT id, chave, label, peso, ordem FROM rubrica_criterios ORDER BY ordem`,
      sql`SELECT role, conteudo FROM messages WHERE session_id = ${sessionId} ORDER BY created_at`
    ])

    const session = sessionData.length > 0 ? sessionData[0] : null

    if (!session || !criterios) {
      return NextResponse.json({ error: 'Sessao nao encontrada.' }, { status: 404 })
    }

    const rubrica = criterios as unknown as RubricaCriterio[]
    const transcriptMessages = ((conversationMessages ?? []) as unknown as TranscriptMessage[])
      .filter(message => message.conteudo && message.conteudo !== '__init__')
    const respostas = transcriptMessages
      .filter(message => message.role === 'user')
      .map(message => message.conteudo)
      .filter(text => text && text !== '__init__')
    const transcript = buildConversationTranscript(transcriptMessages)

    if (respostas.length === 0) {
      return NextResponse.json(
        { error: 'Nao ha respostas do aluno para avaliar.' },
        { status: 400 },
      )
    }

    let bookContext = ''
    try {
      const bookId = String(session.book_id ?? '')
      if (bookId) {
        bookContext = await retrieveContext(
          bookId,
          buildDiagnosticRetrievalQuery(respostas, transcript),
          8,
        )
      }
    } catch (error) {
      if (isAIRateLimitError(error)) throw error
      bookContext = ''
    }

    const criterionEntries = await Promise.all(
      rubrica.map(async criterio => [
        criterio.chave,
        await evaluateCriterion(criterio, transcript, respostas, bookContext),
      ] as const),
    )

    let scorePorCriterio = normalizeScores(
      rubrica,
      Object.fromEntries(criterionEntries),
      respostas,
    )

    let baixaConfianca =
      respostas.length < rubrica.length ||
      respostas.filter(resposta => /nao lembro|não lembro|nao sei|não sei/i.test(resposta)).length >= 2

    if (isLikelyInvalidZeroResult(rubrica, scorePorCriterio, respostas)) {
      const recovered = fallbackDiagnostico(rubrica, respostas)
      scorePorCriterio = recovered.score_por_criterio
      baixaConfianca = true
    }

    const scoreTotal = calculateScoreTotal(rubrica, scorePorCriterio)
    const resumoDiagnostico = await generateResumoDiagnostico(
      rubrica,
      scorePorCriterio,
      transcript,
      scoreTotal,
      bookContext,
    )
    const evidencias = Object.fromEntries(
      Object.entries(scorePorCriterio).map(([chave, value]) => [chave, value.evidencias]),
    )

    let diagnostico: { id: string }
    try {
      const result = await sql`
        INSERT INTO diagnosticos (
          session_id, score_total, score_por_criterio, parecer, evidencias, dicas_revisao, baixa_confianca
        ) VALUES (
          ${sessionId}, ${scoreTotal}, ${sql.json(scorePorCriterio)}, ${resumoDiagnostico.parecer}, ${sql.json(evidencias)}, ${sql.json(resumoDiagnostico.dicasRevisao)}, ${baixaConfianca}
        ) RETURNING id
      `
      diagnostico = result[0] as { id: string }
    } catch (insertError) {
      const message = insertError instanceof Error ? insertError.message : 'Erro ao salvar diagnostico.'
      return NextResponse.json({ error: message }, { status: 500 })
    }

    await sql`UPDATE sessions SET encerrado_em = ${new Date().toISOString()} WHERE id = ${sessionId}`

    return NextResponse.json({
      sessionId,
      diagnosticoId: diagnostico.id,
      scoreTotal,
    })
  } catch (error) {
    const message = formatAIErrorMessage(error)
    return NextResponse.json({ error: message }, { status: isAIRateLimitError(error) ? 429 : 500 })
  }
}
