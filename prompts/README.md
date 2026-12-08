# Prompts do LivroAberto

Esta pasta centraliza todos os prompts e textos orientativos usados pela IA na aplicação, separados por domínio.

## Estrutura

- `chat/` — Prompts da entrevista avaliativa com o aluno e das consultas RAG:
  - `avaliador-system.md`: system prompt principal do avaliador no chat.
  - `orientacao-oral.md`: orientações complementares anexadas quando a avaliação está no modo oral (texto fluido para síntese de voz e tolerância à transcrição).
  - `mensagem-inicial.md`: mensagem sintética que dispara a abertura da entrevista.
  - `retrieval-com-historico.md`: consulta de recuperação RAG quando já há histórico.
  - `retrieval-inicial.md`: consulta de recuperação RAG para a primeira cena do livro.
- `diagnostico/` — Prompts e guias usados na geração do diagnóstico final:
  - `avaliar-criterio.md`: avaliação individual de cada critério da rubrica.
  - `resumo-parecer.md`: parecer docente geral e geração de dicas de revisão.
  - `rubrica/escala-pontuacao.md`: escala rigorosa de notas (0 a 10).
  - `rubrica/criterios-avaliacao.md`: critérios detalhados de avaliação (um por seção `## <chave>`).
  - `rubrica/orientacoes-melhoria.md`: orientações de melhoria por critério (um por seção `## <chave>`).

## Convenções

- Variáveis dinâmicas usam o formato `{{nome_da_variavel}}` e são interpoladas pelos módulos tipados em `src/prompts/`.
- Arquivos de guia por critério (`criterios-avaliacao.md` e `orientacoes-melhoria.md`) usam cabeçalhos `## <chave>` correspondentes às chaves cadastradas em `rubrica_criterios`.
