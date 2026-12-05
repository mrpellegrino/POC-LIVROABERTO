create extension if not exists pgcrypto;
create extension if not exists vector;

create table if not exists books (
  id                uuid primary key default gen_random_uuid(),
  titulo            text not null,
  storage_path      text,
  indexado_em       timestamptz,
  index_status      text not null default 'idle',
  index_progress    int not null default 0,
  index_message     text,
  index_error       text,
  index_started_at  timestamptz,
  index_finished_at timestamptz
);

create table if not exists chunks (
  id        uuid primary key default gen_random_uuid(),
  book_id   uuid references books(id) on delete cascade,
  conteudo  text not null,
  embedding vector(768)
);

create index if not exists chunks_book_id_idx
  on chunks (book_id);

create index if not exists chunks_embedding_hnsw_idx
  on chunks using hnsw (embedding vector_cosine_ops);

create table if not exists sessions (
  id           uuid primary key default gen_random_uuid(),
  aluno_nome   text not null,
  book_id      uuid references books(id),
  iniciado_em  timestamptz default now(),
  encerrado_em timestamptz
);

create table if not exists messages (
  id         uuid primary key default gen_random_uuid(),
  session_id uuid references sessions(id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  conteudo   text not null,
  created_at timestamptz default now()
);

create index if not exists messages_session_id_created_at_idx
  on messages (session_id, created_at);

create table if not exists rubrica_criterios (
  id    uuid primary key default gen_random_uuid(),
  chave text not null unique,
  label text not null,
  peso  numeric not null check (peso >= 0 and peso <= 100),
  ordem int not null
);

create table if not exists diagnosticos (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid references sessions(id) on delete cascade,
  score_total        numeric,
  score_por_criterio jsonb,
  parecer            text,
  evidencias         jsonb,
  dicas_revisao      jsonb not null default '[]'::jsonb,
  baixa_confianca    boolean default false,
  created_at         timestamptz default now()
);
