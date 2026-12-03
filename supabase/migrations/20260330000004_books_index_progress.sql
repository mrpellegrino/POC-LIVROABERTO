alter table books
  add column if not exists index_status text not null default 'idle',
  add column if not exists index_progress int not null default 0,
  add column if not exists index_message text,
  add column if not exists index_error text,
  add column if not exists index_started_at timestamptz,
  add column if not exists index_finished_at timestamptz;

update books
set
  index_status = case
    when indexado_em is not null then 'completed'
    else 'idle'
  end,
  index_progress = case
    when indexado_em is not null then 100
    else 0
  end,
  index_message = case
    when indexado_em is not null then coalesce(index_message, 'Indexacao concluida.')
    else coalesce(index_message, 'Aguardando upload do PDF.')
  end
where index_status is null
   or index_message is null;
