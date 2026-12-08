# LuminiAi / LivroAberto (POC)

Aplicação web fullstack para **avaliação de leitura assistida por IA**. Professores cadastram livros em PDF e configuram pesos da rubrica pedagógica; os alunos realizam uma entrevista adaptativa via chat baseada exclusivamente nos trechos recuperados do livro (RAG com `pgvector`); ao final, o sistema gera um diagnóstico detalhado com nota por critério, evidências e dicas de revisão.

---

## Arquitetura e Stack

O projeto é uma aplicação **fullstack monolítica em Next.js (App Router)** — frontend e backend rodam no mesmo servidor Node.js, conectados a um banco **PostgreSQL 16 com `pgvector`**:

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, shadcn/ui, Lucide Icons
- **Backend (dentro do Next.js):**
  - Route Handlers (`src/app/api/`) e Server Actions (`src/app/actions.ts`)
  - Casos de uso (`src/usecases/`) para regras de negócio
  - Acesso ao banco via driver `postgres` (`src/lib/db.ts`)
- **IA & RAG:**
  - [Vercel AI SDK (`ai`)](https://sdk.vercel.ai/) + `@ai-sdk/openai-compatible` apontando para o **OpenRouter**
  - Extração de texto de PDF com `pdf-parse`
  - Chunking com sobreposição (500 palavras / overlap de 50 palavras) e geração de embeddings em lote (`embedMany`)
  - Busca vetorial por similaridade de cosseno no PostgreSQL via extensão `pgvector` (índice HNSW + função SQL `match_chunks`)
- **Banco de Dados:** PostgreSQL 16 + `pgvector` (`pgvector/pgvector:pg16`)
- **Testes:** Vitest + Testing Library

---

## Estrutura do Projeto

```text
.
├── db/
│   └── init/
│       ├── 01_schema.sql          # Extensões (pgcrypto, vector), tabelas e índice HNSW
│       ├── 02_functions.sql       # Função match_chunks para busca vetorial
│       └── 03_seed.sql            # Livros de exemplo e critérios iniciais da rubrica
├── prompts/
│   ├── chat/                      # Prompts do avaliador no chat e consultas RAG (.md)
│   └── diagnostico/               # Prompts de avaliação, parecer e guias de rubrica (.md)
├── src/
│   ├── app/
│   │   ├── page.tsx               # Tela inicial do aluno (seleção de livro, tipo de avaliação e início)
│   │   ├── chat/page.tsx          # Entrevista de avaliação de leitura com IA (escrita ou oral)
│   │   ├── resultado/[sessionId]/ # Relatório final com notas, evidências e dicas de revisão
│   │   ├── admin/page.tsx         # Painel do professor (livros, upload/retomada, rubrica, diagnósticos)
│   │   ├── actions.ts             # Server Actions (listagens, criação de sessão, rubrica)
│   │   └── api/
│   │       ├── admin/livros/route.ts                  # GET / POST / DELETE de livros e indexação
│   │       ├── admin/livros/[bookId]/retomar/route.ts # POST para retomar indexação interrompida
│   │       ├── audio/speech/route.ts                  # POST síntese de voz (TTS) via OpenRouter
│   │       ├── audio/transcriptions/route.ts          # POST transcrição de áudio (STT) via OpenRouter
│   │       ├── chat/route.ts                          # Streaming do chat avaliativo com RAG
│   │       └── diagnostico/route.ts                   # Geração e persistência do diagnóstico final
│   ├── components/                # Componentes de interface (chat, oral-evaluation, book-card, score-bar, ui/)
│   ├── hooks/                     # Hooks React (use-voice-recorder com detecção de silêncio e timer)
│   ├── lib/
│   │   ├── db.ts                  # Pool de conexão PostgreSQL
│   │   ├── openrouter.ts          # Configuração compartilhada da API e modelos OpenRouter
│   │   ├── rag.ts                 # Chunking, embeddings em lote e indexação/retomada RAG
│   │   ├── scoring.ts             # Cálculo ponderado pela rubrica e áreas de melhoria
│   │   └── types.ts               # Tipagens compartilhadas
│   ├── prompts/                   # Loader tipado e builders que carregam os arquivos em prompts/
│   └── usecases/
│       ├── resume-book-indexing.usecase.ts # Caso de uso de retomada de indexação por erro
│       ├── synthesize-speech.usecase.ts    # Caso de uso TTS (fish-audio/s3-pro:free)
│       └── transcribe-audio.usecase.ts     # Caso de uso STT (fish-audio/transcribe-2-pro:free)
├── tests/                         # Testes unitários (Vitest)
├── docker-compose.yml             # PostgreSQL 16 + pgvector local
└── nixpacks.toml                  # Configuração de build Node 22 para Dokploy / Nixpacks
```

---

## Variáveis de Ambiente

Copie `.env.example` para `.env.local` (e opcionalmente `.env` para o Docker Compose local):

```bash
cp .env.example .env.local
```

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `DATABASE_URL` | Sim | String de conexão PostgreSQL (ex.: `postgresql://postgres:postgrespassword@127.0.0.1:5434/livroaberto`) |
| `OPENROUTER_API_KEY` | Sim | Chave de API do [OpenRouter](https://openrouter.ai/) |
| `OPENROUTER_BASE_URL` | Não | Base URL compatível com OpenAI (padrão: `https://openrouter.ai/api/v1`) |
| `OPENROUTER_CHAT_MODEL` | Sim | Modelo usado no chat e diagnóstico (ex.: `nvidia/nemotron-3-ultra-550b-a55b:free`) |
| `OPENROUTER_EMBEDDING_MODEL` | Sim | Modelo usado para embeddings RAG (ex.: `nvidia/nemotron-3.5-embed-8b:free`) |
| `OPENROUTER_TTS_MODEL` | Não | Modelo de síntese de voz para avaliação oral (padrão: `fish-audio/s3-pro:free`) |
| `OPENROUTER_STT_MODEL` | Não | Modelo de transcrição de voz para avaliação oral (padrão: `fish-audio/transcribe-2-pro:free`) |
| `OPENROUTER_TTS_VOICE` | Não | ID nativo de voz do Fish Audio (opcional; omitir usa voz padrão do modelo) |
| `EMBEDDING_DIM` | Não | Dimensão armazenada no `pgvector` (padrão: `768`, alinhado com `vector(768)` no SQL) |
| `EMBEDDING_BATCH_SIZE` | Não | Quantidade de chunks enviados por requisição em lote (padrão: `24`) |
| `EMBEDDING_BATCH_DELAY_MS` | Não | Pausa em ms entre lotes (padrão: `3500` para modelos `:free`, `0` para modelos pagos) |

> **Atenção:** o schema SQL atual usa `vector(768)`. Caso o modelo retorne outra dimensão (ex.: `4096`), o código ajusta automaticamente para `EMBEDDING_DIM`.

---

## Como Rodar Localmente

### Pré-requisitos
- **Node.js >= 22**
- **Docker** e **Docker Compose**

### Passo a passo

1. **Suba o PostgreSQL com `pgvector`:**
   ```bash
   docker compose up -d
   ```
   Na primeira inicialização (volume vazio), os scripts em `db/init/` (`01_schema.sql`, `02_functions.sql` e `03_seed.sql`) são executados automaticamente na porta `5434`.

   > Para recriar o banco local do zero aplicando os scripts novamente:
   > ```bash
   > docker compose down -v
   > docker compose up -d
   > ```

2. **Configure as variáveis de ambiente:**
   Edite `.env.local` com sua `OPENROUTER_API_KEY` e os modelos desejados.

3. **Instale as dependências e inicie o servidor:**
   ```bash
   npm install
   npm run dev
   ```

4. **Acesse no navegador:**
   - Aluno: `http://localhost:3000`
   - Professor (Admin): `http://localhost:3000/admin`

### Scripts úteis

```bash
npm run dev       # Servidor de desenvolvimento
npm run build     # Build de produção Next.js
npm run start     # Inicia build de produção
npm run lint      # Verificação ESLint
npm run test:run  # Executa a suíte de testes unitários (Vitest)
```

---

## Indexação de PDFs e Retomada após Erro

- Ao cadastrar um livro em `/admin`, o PDF é salvo em `tmp/books/<bookId>/` e dividido em trechos (chunks).
- Os embeddings são gerados em **lotes (`embedMany`)** e persistidos incrementalmente na tabela `chunks`.
- Se o processo for interrompido por erro (por exemplo, rate limit da API do OpenRouter ou queda de conexão):
  - A indexação é interrompida com status **`Falhou`**.
  - Os chunks já processados e o progresso alcançado permanecem salvos no banco.
  - O botão **`Retomar`** aparece no card do livro em `/admin`, permitindo continuar a geração de embeddings exatamente a partir do próximo chunk pendente, sem apagar os chunks já gravados.

---

## Como Fazer Deploy em Produção (VPS + Dokploy)

O repositório já está pronto para deploy em **Dokploy** (Docker Swarm + Traefik) utilizando **Nixpacks** com **Node 22** (configurado em `nixpacks.toml` e `package.json`).

### 1. Subir o PostgreSQL com `pgvector` na rede do Dokploy

Você pode criar um banco Postgres no Dokploy alterando a imagem para **`pgvector/pgvector:pg16`**, ou subir o serviço diretamente na `dokploy-network` via SSH na VPS:

```bash
docker service create \
  --name pos-projetofinal-pgvector \
  --network dokploy-network \
  --replicas 1 \
  --mount type=volume,source=pos_projetofinal_pgdata,target=/var/lib/postgresql/data \
  -e POSTGRES_USER=livroaberto \
  -e POSTGRES_PASSWORD=<SENHA_FORTE> \
  -e POSTGRES_DB=livroaberto \
  pgvector/pgvector:pg16
```

### 2. Inicializar o Schema e Seed no Banco

Com o container do Postgres rodando, aplique os 3 scripts SQL em `db/init/`:

```bash
PG_CID=$(docker ps -q --filter name=pos-projetofinal-pgvector | head -n 1)
cat db/init/01_schema.sql db/init/02_functions.sql db/init/03_seed.sql | \
  docker exec -i "$PG_CID" psql -v ON_ERROR_STOP=1 -U livroaberto -d livroaberto
```

### 3. Criar a Aplicação no Dokploy

1. Crie um novo serviço do tipo **Application** no projeto/ambiente desejado.
2. Em **General → Source**, conecte o repositório Git (`branch: main`).
3. Em **General → Build Type**, mantenha **Nixpacks** — o arquivo `nixpacks.toml` na raiz garante:
   - `nodejs_22`
   - `npm ci --include=dev --include=optional --no-audit --no-fund` (instala os binários nativos Linux do Tailwind v4)
   - `npm run build` e `npm run start`

### 4. Configurar Variáveis de Ambiente no Dokploy

Na aba **Environment** da aplicação, informe:

```env
DATABASE_URL=postgresql://livroaberto:<SENHA_FORTE>@pos-projetofinal-pgvector:5432/livroaberto
OPENROUTER_API_KEY=<SUA_CHAVE_OPENROUTER>
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_CHAT_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free
OPENROUTER_EMBEDDING_MODEL=nvidia/nemotron-3.5-embed-8b:free
EMBEDDING_DIM=768
```

### 5. Montar Volume Persistente para os PDFs

Para que os arquivos PDF enviados continuem disponíveis entre redeploys (necessário também para o botão **Retomar**):

- Na aba **Advanced → Mounts**, adicione um **Volume Mount**:
  - **Volume Name:** `pos_projetofinal_uploads`
  - **Mount Path:** `/app/tmp/books`

### 6. Configurar Domínio e HTTPS

1. Na aba **Domains**, adicione o domínio desejado (ou gere um domínio automático `.sslip.io` / `.traefik.me`).
2. Defina **Container Port:** `3000`.
3. Ative **HTTPS** com **Certificate Provider:** `Let's Encrypt`.
4. Clique em **Deploy** (ou faça `git push` na branch `main` se o webhook de auto-deploy estiver ativo).

### 7. Verificar o Deploy

Após o build finalizar, teste as rotas principais:

```bash
curl -I https://<SEU_DOMINIO>/
curl -I https://<SEU_DOMINIO>/admin
curl https://<SEU_DOMINIO>/api/admin/livros
```

Todas devem responder **HTTP 200** com os livros retornados diretamente do PostgreSQL + `pgvector`.
