create or replace function match_chunks(
  query_embedding vector(768),
  match_book_id   uuid,
  match_count     int default 5
)
returns table (conteudo text, similarity float)
language sql
stable
as $$
  select
    conteudo,
    1 - (embedding <=> query_embedding) as similarity
  from chunks
  where book_id = match_book_id
  order by embedding <=> query_embedding
  limit match_count;
$$;
