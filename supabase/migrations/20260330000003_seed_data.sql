insert into books (titulo)
values
  ('O Hobbit'),
  ('Reinacoes de Narizinho')
on conflict do nothing;

insert into rubrica_criterios (chave, label, peso, ordem)
values
  ('factual', 'Conhecimento factual do enredo', 30, 1),
  ('personagens', 'Personagens e motivacoes', 20, 2),
  ('interpretacao', 'Interpretacao de temas', 20, 3),
  ('consistencia', 'Consistencia entre respostas', 15, 4),
  ('especificidade', 'Especificidade / evidencias de leitura', 15, 5)
on conflict (chave) do update
set label = excluded.label,
    peso = excluded.peso,
    ordem = excluded.ordem;
