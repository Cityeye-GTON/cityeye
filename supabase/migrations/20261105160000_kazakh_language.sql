-- Kazakh for what residents see: directory names, and the message that their
-- site was cleaned. A chat keeps its language; names without a translation show
-- in Russian. The translations are a draft for a native speaker to review.

alter table public.telegram_sessions
  add column if not exists lang text check (lang in ('ru', 'kk'));

alter table public.directions
  add column if not exists name_kk text,
  add column if not exists region_kk text;
alter table public.voice_services add column if not exists name_kk text;
alter table public.voice_topics add column if not exists name_kk text;
alter table public.voice_districts add column if not exists name_kk text;

update public.directions
set name_kk = 'Қоқыс алаңдарының мониторингі', region_kk = 'Қонаев'
where slug = 'waste-konaev';

update public.directions
set name_kk = 'Аудан дауысы', region_kk = 'Абай облысы'
where slug = 'voice-abai';

update public.voice_services s set name_kk = x.kk
from (values
  ('Отдел ЖКХ', 'ТКШ бөлімі'),
  ('Отдел дорог и строительства', 'Жолдар және құрылыс бөлімі'),
  ('Отдел транспорта', 'Көлік бөлімі'),
  ('Аппарат акима', 'Әкім аппараты')
) as x(ru, kk)
where s.name = x.ru;

update public.voice_topics t set name_kk = x.kk
from (values
  ('Дороги и тротуары', 'Жолдар мен тротуарлар'),
  ('Уличное освещение', 'Көше жарығы'),
  ('Вода и канализация', 'Су және кәріз'),
  ('Отопление', 'Жылыту'),
  ('Мусор и благоустройство', 'Қоқыс және абаттандыру'),
  ('Общественный транспорт', 'Қоғамдық көлік'),
  ('Другое', 'Басқа')
) as x(ru, kk)
where t.name = x.ru;

update public.voice_districts d set name_kk = x.kk
from (values
  ('город Семей', 'Семей қаласы'),
  ('город Курчатов', 'Курчатов қаласы'),
  ('Абайский район', 'Абай ауданы'),
  ('Аксуатский район', 'Ақсуат ауданы'),
  ('Аягозский район', 'Аягөз ауданы'),
  ('Бескарагайский район', 'Бесқарағай ауданы'),
  ('Бородулихинский район', 'Бородулиха ауданы'),
  ('Жарминский район', 'Жарма ауданы'),
  ('Кокпектинский район', 'Көкпекті ауданы'),
  ('Урджарский район', 'Үржар ауданы')
) as x(ru, kk)
where d.name = x.ru;

-- A site turning clean tells everyone waiting on it, in their language.
create or replace function public.waste_apply_status(
  p_site_id uuid,
  p_status text,
  p_photo_url text,
  p_role text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_report_id uuid;
  v_site public.waste_sites%rowtype;
  v_notified integer;
begin
  insert into public.waste_status_reports (site_id, status, reporter_role, photo_url)
  values (p_site_id, p_status, p_role, p_photo_url)
  returning id into v_report_id;

  update public.waste_sites
  set current_status = p_status,
      status_at = now(),
      status_photo_url = p_photo_url,
      stale_logged_at = null
  where id = p_site_id
  returning * into v_site;

  if p_status = 'clean' then
    with notified as (
      delete from public.telegram_watchers where site_id = p_site_id returning chat_id
    )
    insert into public.telegram_outbox (chat_id, body, photo_url)
    select
      n.chat_id,
      case
        when s.lang = 'kk' then format('%s мекенжайындағы алаң тазаланды. Хабарлағаныңызға рахмет!', v_site.address)
        else format('Площадку по адресу %s убрали. Спасибо, что сообщили!', v_site.address)
      end,
      p_photo_url
    from notified n
    left join public.telegram_sessions s on s.chat_id = n.chat_id;

    get diagnostics v_notified = row_count;

    if v_notified > 0 then
      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_site.direction_id,
        'site_cleaned_notifies',
        format('Площадка %s убрана: жителям отправлено фото «после»', v_site.code),
        'waste_site',
        p_site_id,
        jsonb_build_object('recipients', v_notified)
      );
    end if;
  end if;

  return v_report_id;
end;
$$;
