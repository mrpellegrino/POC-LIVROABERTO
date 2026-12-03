alter table diagnosticos
add column if not exists dicas_revisao jsonb not null default '[]'::jsonb;
