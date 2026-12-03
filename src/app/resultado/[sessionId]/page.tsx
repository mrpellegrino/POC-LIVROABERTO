import { notFound } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ScoreBar } from '@/components/score-bar'
import { buildImprovementAreas } from '@/lib/scoring'
import { sql } from '@/lib/db'
import type { RubricaCriterio, ScorePorCriterio, StudyTip } from '@/lib/types'

type ResultadoPageProps = {
  params: Promise<{ sessionId: string }>
}

export const dynamic = 'force-dynamic'

export default async function ResultadoPage({ params }: ResultadoPageProps) {
  const { sessionId } = await params

  const [diagnosticos, rubrica] = await Promise.all([
    sql`
      SELECT d.*, 
             row_to_json(s) as sessions
      FROM diagnosticos d
      JOIN (
        SELECT s.id, s.aluno_nome, row_to_json(b) as books
        FROM sessions s
        JOIN (SELECT id, titulo FROM books) b ON s.book_id = b.id
      ) s ON d.session_id = s.id
      WHERE d.session_id = ${sessionId}
      ORDER BY d.created_at DESC
      LIMIT 1
    `,
    sql`SELECT chave, label, peso, ordem FROM rubrica_criterios ORDER BY ordem`
  ])
  const diagnostico = diagnosticos.length > 0 ? diagnosticos[0] : null

  if (!diagnostico) notFound()

  const session = (diagnostico as any).sessions as {
    aluno_nome: string
    books: { titulo: string }
  }
  const criterios = rubrica as unknown as RubricaCriterio[]
  const scores = diagnostico.score_por_criterio as unknown as Record<string, ScorePorCriterio>
  const dicasRevisao = (
    diagnostico.dicas_revisao ??
    buildImprovementAreas(criterios, scores).map(area => ({
      criterio: area.label,
      episodio: area.orientacao,
      nao_entendeu:
        area.analise ?? 'Esse ponto precisa ser revisto com mais calma para ganhar seguranca.',
      o_que_rever: area.orientacao,
      como_rever: 'Releia o trecho, sublinhe os fatos centrais e reescreva a cena com suas palavras.',
    }))
  ) as StudyTip[]

  return (
    <main className="page-shell mx-auto max-w-3xl space-y-7">
      <header className="space-y-3 text-center">
        <p className="eyebrow">LuminiAi / seu percurso</p>
        <h1 className="display-serif text-4xl text-primary sm:text-5xl">Resultado da avaliacao</h1>
        <p className="text-muted-foreground">
          {session.aluno_nome} · {session.books.titulo}
        </p>
      </header>

      <Card className="paper-panel overflow-hidden rounded-[1.25rem]">
        <CardContent className="relative pt-8 text-center">
          <div className="absolute inset-x-0 top-0 h-1 bg-accent" />
          <p className="text-7xl font-semibold tracking-tight text-primary">{Number(diagnostico.score_total ?? 0).toFixed(1)}</p>
          <p className="text-lg text-muted-foreground">/10</p>
          {diagnostico.baixa_confianca ? (
            <Badge variant="destructive" className="mt-3">
              Baixa confianca - requer revisao docente
            </Badge>
          ) : null}
        </CardContent>
      </Card>

      <Card className="rounded-[1.25rem]">
        <CardHeader>
          <CardTitle>Desempenho por criterio</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {criterios.map(criterio => {
            const score = scores[criterio.chave]
            if (!score) return null
            return (
              <div key={criterio.chave} className="space-y-2">
                <ScoreBar
                  label={criterio.label}
                  score={score.score}
                  peso={Number(criterio.peso)}
                />
                {score.analise ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">{score.analise}</p>
                ) : null}
              </div>
            )
          })}
        </CardContent>
      </Card>

      <Card className="rounded-[1.25rem]">
        <CardHeader>
          <CardTitle>Dicas de revisao</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {dicasRevisao.map(dica => (
            <div key={`${dica.criterio}-${dica.episodio}`} className="space-y-2 rounded-lg border p-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-medium">{dica.criterio}</p>
                  <p className="text-sm text-muted-foreground">{dica.episodio}</p>
                </div>
                <Badge variant="outline">Rever</Badge>
              </div>
              <div className="space-y-1 text-sm leading-relaxed text-muted-foreground">
                <p>
                  <span className="font-medium text-foreground">O que nao ficou claro:</span>{' '}
                  {dica.nao_entendeu}
                </p>
                <p>
                  <span className="font-medium text-foreground">O que revisar:</span>{' '}
                  {dica.o_que_rever}
                </p>
                <p>
                  <span className="font-medium text-foreground">Como estudar:</span>{' '}
                  {dica.como_rever}
                </p>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="rounded-[1.25rem]">
        <CardHeader>
          <CardTitle>Parecer</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{diagnostico.parecer}</p>
        </CardContent>
      </Card>

      <Card className="rounded-[1.25rem]">
        <CardHeader>
          <CardTitle>Evidencias das respostas</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {(rubrica as unknown as RubricaCriterio[]).map(criterio => {
            const score = scores[criterio.chave]
            if (!score?.evidencias?.length) return null
            return (
              <section key={criterio.chave} className="space-y-2">
                <h3 className="text-sm font-medium">{criterio.label}</h3>
                <ul className="space-y-1">
                  {score.evidencias.map((evidencia, index) => (
                    <li
                      key={`${criterio.chave}-${index}`}
                      className="border-l-2 pl-3 text-sm italic text-muted-foreground"
                    >
                      "{evidencia}"
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </CardContent>
      </Card>
    </main>
  )
}
