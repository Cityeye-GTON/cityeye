-- One meaning per column:
--   category: machine code from a fixed list, used for grouping and analytics
--   type:     human-readable label, used for display only
-- Before this, category was null on some rows and type held a mix of codes
-- ('road', 'light') and free text, so each screen grouped reports differently.

update public.reports
set category = case
  when coalesce(type, '') ~* 'light|освещ|фонар' then 'lighting'
  when coalesce(type, '') ~* 'road|яма|дорож|парков|полоса' then 'road'
  when coalesce(type, '') ~* 'waste|trash|мусор|контейнер' then 'waste'
  when coalesce(type, '') ~* 'green|зелен|дерев' then 'greenery'
  when coalesce(type, '') ~* 'utilit|вода|водопровод|канализ|коммун' then 'utilities'
  else 'other'
end
where category is null
   or category not in ('road', 'lighting', 'greenery', 'utilities', 'waste', 'other');

update public.reports
set type = case category
  when 'road' then 'Дорога'
  when 'lighting' then 'Освещение'
  when 'greenery' then 'Озеленение'
  when 'utilities' then 'Коммунальные сети'
  when 'waste' then 'Мусор'
  else 'Другое'
end
where type is null
   or lower(type) in ('road', 'light', 'lighting', 'greenery', 'utilities', 'waste', 'other');

alter table public.reports alter column category set default 'other';
alter table public.reports alter column category set not null;

alter table public.reports drop constraint if exists reports_category_check;
alter table public.reports
  add constraint reports_category_check
  check (category in ('road', 'lighting', 'greenery', 'utilities', 'waste', 'other'));
