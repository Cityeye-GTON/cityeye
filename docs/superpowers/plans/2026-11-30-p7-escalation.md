# П7 «Эскалация по ступеням» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Просрочка задания площадки (Қонаев) или системной проблемы (Абай) поднимается по 1–3 ступеням, которые сотрудник настраивает в «Настройках»; выше последней включённой ступени сообщения не уходят.

**Architecture:** Ступени — таблица `escalation_levels`, получатели — `telegram_escalation_chats` с колонкой `level`, отправленные шаги — `escalation_steps` (журнал + защита от повторов). Существующие `waste_run_rules()` / `voice_run_rules()` (pg_cron, каждые 5 мин) переписываются на ступени. Кабинет: новая секция «Сообщения о просрочке» в «Настройках» обоих направлений и история в карточке.

**Tech Stack:** Next.js 16 через vinext (Cloudflare Workers), Supabase Postgres (миграции, pg_cron), Telegram outbox, `node scripts/*.mjs`, SQL-тесты DO-блоком с откатом.

**Spec:** `docs/superpowers/specs/2026-11-30-p7-escalation-design.md`

## Global Constraints
- Ступени 1–3 на направление; `name` 1–60 символов; `delay_hours` 0–720 (часов после срока); включаются подряд (нельзя 3 без 2; ступень 1 выключить нельзя).
- Потолок — последняя включённая ступень; выше не уходит ничего.
- Ступень срабатывает только если `due_at + delay_hours >= enabled_at` ступени.
- Қонаев: цепочка идёт только для `status = 'open'` (не `needs_review`, не `done`). Абай: только `status = 'open'`.
- Новый цикл (`escalation_cycle + 1`, цепочка с ступени 1): отклонение фото (`waste_review_task`, не одобрено), одобренное продление (`waste_decide_extension`), возврат в работу (`ticket_confirm`, `ticket_confirm_by_chat` — там, где сейчас `escalated_at = null`).
- `escalated_at` = время первой ступени текущего цикла (как сейчас читают сводки и ситуационный центр).
- Утренняя сводка и любые другие рассылки по `telegram_escalation_chats` — только `level = 1`.
- Тексты Telegram RU/KK по `telegram_sessions.lang`: Қонаев «Площадка {код}, {адрес}: срок вывоза истёк {N} ч назад.» / «Алаң {код}, {адрес}: шығару мерзімі {N} сағ бұрын өтті.»; Абай «Проблема «{тема}», ответственный {служба}: срок истёк {N} дн. назад.» / ««{тема}» мәселесі, жауапты {служба}: мерзімі {N} күн бұрын өтті.» (`N` — целые часы/дни с `due_at`, минимум 0).
- В интерфейсе и сообщениях нет слов «эскалация», «нарушение», «ИИ». Секция называется «Сообщения о просрочке».
- База только миграцией (файл + `apply_migration` с тем же SQL; в живую базу применяет ведущий); функции `security definer`, `set search_path = public`, revoke public/anon/authenticated, grant service_role.
- Демо (`is_demo`) — 0 строк в `telegram_outbox`. Тесты не шлют реальных сообщений.
- Права: менять ступени и отключать получателей — те же роли, что `direction_assert_can_configure` (Қонаев: inspector, akimat; Абай: akimat), с записью `settings_changed` в `automation_log`.
- Не путать со старым `app/api/escalation/route.js` (другая, устаревшая логика) — его не трогать.

## Review Focus
1. Включили ступень 2 при 40 старых просрочках → начальник не получает ни одного сообщения по старым (Task 2: тест `enabled_at`).
2. Cron запустился дважды подряд → ровно одна строка `escalation_steps` и одно сообщение на ступень (Task 2: тест двух запусков).
3. Ступень выключили, когда по ней уже идут задания → новые шаги этой ступени не создаются, история остаётся (Task 2: тест).
4. Один чат подключён к ступеням 1 и 2 → получает оба сообщения, отключение со ступени 2 не снимает со ступени 1 (Task 1: тест `escalation_remove_recipient`).
5. У направления нет ступеней (новое направление после миграции) → правило не падает; при создании направления ступень 1 появляется (Task 1: триггер на `directions`, тест).

---

### Task 1: База — ступени, получатели, настройки
**Files:** Create `supabase/migrations/20261130100000_escalation_levels.sql`; Test `scripts/testEscalationLevelsDb.sql` (DO-блок с меткой `ESCALATION_LEVELS_TEST_PASSED`, как `scripts/testDemoTelegramDb.sql`).

**Interfaces:**
- Produces:
  - table `escalation_levels(direction_id uuid, level smallint 1..3, name text, delay_hours integer, enabled boolean, enabled_at timestamptz, primary key (direction_id, level))`.
  - `telegram_escalation_chats.level smallint not null default 1`, PK → `(direction_id, level, chat_id)`.
  - `telegram_invites.level smallint` (обязателен при `purpose = 'escalation'`).
  - table `escalation_steps(id bigserial, entity_type text check in ('waste_task','voice_problem'), entity_id uuid, direction_id uuid, cycle integer, level smallint, sent_at timestamptz default now(), recipients integer, unique (entity_type, entity_id, cycle, level))`.
  - `waste_tasks.escalation_cycle integer not null default 1`, `voice_problems.escalation_cycle integer not null default 1`.
  - `escalation_get_levels(p_direction_slug text) returns jsonb` — `[{level,name,delay_hours,enabled,recipients:[{recipient text,label text}]}]`; `recipient` = `md5(chat_id::text)` (сам chat_id наружу не отдаётся); `label` — имя из `telegram_sessions`, если хранится, иначе «Получатель N».
  - `escalation_update_levels(p_direction_slug text, p_levels jsonb, p_actor_role text, p_via_demo boolean) returns jsonb` — проверки из Global Constraints, `enabled_at = now()` при переходе выкл → вкл, журнал `settings_changed`; ошибки P0001 с русским текстом, 42501 на права.
  - `escalation_remove_recipient(p_direction_slug text, p_level smallint, p_recipient text, p_actor_role text, p_via_demo boolean) returns void` — удаляет только с этой ступени, журнал.
  - `telegram_create_invite(p_direction_slug, p_purpose, p_actor_role, p_via_demo, p_level smallint default null)`; `telegram_accept_invite` вставляет `(direction_id, level, chat_id) on conflict do nothing`.
  - `direction_send_digests` — получатели только `level = 1`.

- [ ] **Step 1: SQL-тест.** Проверки: у каждого направления есть ступень 1 «Ответственный», `delay_hours = 0`, включена; существующие чаты стали `level = 1`; новое направление сразу получает ступень 1; ступень 3 вкл при 2 выкл → P0001; `delay_hours = 721` → P0001; пустое имя → P0001; роль `carrier` → 42501; выключение ступени 1 → P0001; включение ступени 2 ставит `enabled_at`, повторное сохранение без изменений его не сдвигает; приглашение `escalation` без level → P0001; принятое приглашение level 2 даёт строку `(dir, 2, chat)`; чат на ступенях 1 и 2, `escalation_remove_recipient(…, 2, md5)` оставляет ступень 1; результат `escalation_get_levels` не содержит chat_id; `direction_send_digests` не пишет в outbox чату только со ступени 2; anon/authenticated не могут выполнить новые функции.
- [ ] **Step 2:** прогнать через Supabase SQL — красный.
- [ ] **Step 3:** миграция: таблицы и колонки; перенос `escalated_at is not null` в `escalation_steps` (cycle 1, level 1, `sent_at = escalated_at`, `recipients = 0`); начальная ступень всем направлениям + триггер `after insert on directions`; новые/изменённые функции; `apply_migration`.
- [ ] **Step 4:** зелёный, после теста в базе ничего не осталось.
- [ ] **Step 5:** commit `feat: escalation levels, recipients per level and settings functions`.

### Task 2: База — правила по ступеням и новые циклы
**Files:** Create `supabase/migrations/20261130100100_escalation_rules.sql`; Test `scripts/testEscalationRulesDb.sql` (метка `ESCALATION_RULES_TEST_PASSED`); Modify `scripts/testDemoTelegramDb.sql` (если его ожидания про один чат эскалации ломаются — обновить под ступени, смысл «демо = 0 сообщений» сохранить).

**Interfaces:**
- Consumes: всё из Task 1.
- Produces: новые версии `waste_run_rules()`, `voice_run_rules()` (возвращают `{stale, escalated}` / `{escalated}`, где `escalated` = число отправленных шагов); `waste_review_task` (отклонение → `escalation_cycle + 1`, `escalated_at = null`); `waste_decide_extension` (одобрено → то же); `ticket_confirm`, `ticket_confirm_by_chat` (везде, где сейчас `escalated_at = null`, ещё и `escalation_cycle + 1`). Остальное в этих функциях — копия последней версии (`20261129100000_demo_never_to_telegram.sql`, `20261125100500_ticket_reopened_with_active_task.sql`, `20261105120000_task_after_photo_time.sql` / `20261105140000_telegram_invites.sql` — взять самую позднюю по времени), изменить только указанное.
- `automation_log`: правила `task_overdue_escalates` / `problem_overdue_escalates` остаются, `details` добавляет `{level, level_name, cycle, recipients}`; `summary`: «Площадка {код}: срок прошёл, сообщено: {название ступени}» / «Системная проблема «{тема}»: срок прошёл, сообщено: {название ступени}».
- `notification_events` пишется только для ступени 1 (как сейчас).

- [ ] **Step 1: SQL-тест** (время задаётся через `due_at` в прошлом). Ступени 1 (0 ч) и 2 (24 ч), обе включены давно: задание просрочено 1 ч → 1 шаг (ступень 1); просрочено 25 ч → 2 шага; два запуска подряд → шагов и строк outbox столько же; задание `needs_review` → 0 шагов; ступень 2 включена только что, просрочка 25 ч → только ступень 1; ступень 3 выключена → шага 3 нет; ступень 2 выключили после шага 1 → шаг 2 не появляется; отклонение фото → `escalation_cycle = 2`, следующий запуск снова шлёт ступень 1; одобренное продление → цикл +1 и до нового срока 0 шагов; Абай: открытая проблема просрочена 2 дня → ступени 1 и 2, после `voice_resolve_problem` новых шагов нет; `ticket_confirm(…, false)` → цикл +1; демо-сущности → шаги пишутся, outbox 0; текст сообщения для `lang = 'kk'` — казахский; `escalated_at` = время первой ступени.
- [ ] **Step 2:** красный.
- [ ] **Step 3:** миграция + `apply_migration`. Отбор `for update skip locked`; вставка шага `on conflict do nothing returning id`, сообщение только если вставка прошла.
- [ ] **Step 4:** зелёный; `scripts/testDemoTelegramDb.sql` тоже зелёный.
- [ ] **Step 5:** commit `feat: overdue messages climb configured levels and stop at the ceiling`.

### Task 3: Сервер — чтение и сохранение ступеней
**Files:** Create `lib/directions/escalationLevels.js`, `app/api/directions/[slug]/escalation/route.js`, `scripts/testEscalationLevels.mjs`; Modify `app/api/directions/[slug]/telegram/route.js` (POST принимает `level`; GET считает `escalation` только по `level = 1`), `lib/client/api.js`, `package.json` (`test:all` + `node scripts/testEscalationLevels.mjs`).

**Interfaces:**
- Produces:
  - `validateLevels(levels: Array<{level, name, delay_hours, enabled}>) -> { ok: true, levels } | { ok: false, error: string, level?: number }` — те же правила, что в базе, тексты ошибок на русском (для подсказки в форме; база всё равно проверяет).
  - `overdueAmount(dueAt: string, now: number, unit: 'hours'|'days') -> number`.
  - Route: `GET` → `{ levels }` (из `escalation_get_levels`); `PUT { levels }` → `escalation_update_levels`; `DELETE { level, recipient }` → `escalation_remove_recipient`; `GET ?entity=waste_task|voice_problem&id=` → `{ steps: [{level, name, sent_at, recipients, cycle}] }` текущего цикла. Права через `resolveDirectionActor` (чтение — сотрудники направления; изменение — роли настройки); ошибки базы через `respondToRule`; rate limit `escalation-settings` 20/60 с.
  - `lib/client/api.js`: `getEscalationLevels(slug, role)`, `saveEscalationLevels(slug, levels, role)`, `removeEscalationRecipient(slug, level, recipient, role)`, `getEscalationSteps(slug, entity, id, role)`; `createTelegramInvite(slug, purpose, role, level)` получает 4-й параметр.

- [ ] **Step 1:** тест `testEscalationLevels.mjs`: `validateLevels` — ступень 3 без 2 → ошибка; 721 → ошибка; пустое имя → ошибка; ступень 1 выкл → ошибка; корректный набор → ok; `overdueAmount` — 6 ч 59 мин → 6; срок в будущем → 0; 2,5 дня в `days` → 2.
- [ ] **Step 2:** красный. **Step 3:** реализация. **Step 4:** зелёный, `npm run lint`.
- [ ] **Step 5:** commit `feat: escalation levels API`.

### Task 4: Кабинет — секция «Сообщения о просрочке»
**Files:** Create `components/directions/EscalationSettings.jsx`; Modify `components/waste/WasteWorkspace.jsx` (`SettingsScreen` ~стр. 1340), экран настроек в `components/voice/VoiceWorkspace.jsx`, `components/directions/TelegramPanel.jsx` и `telegramInvites` в `lib/directions/modules.js` (приглашение `escalation` переезжает в ступени; приглашение перевозчиков остаётся), строки RU/KK в i18n кабинета (`lib/i18n/messages.js` или где лежат строки `common.settings`).

**Interfaces:**
- Consumes: клиентские функции и `validateLevels` из Task 3.
- Produces: `<EscalationSettings direction roleId canEdit />`.

Вид (стиль кабинета: светлый, системный шрифт, плоские карточки):
```
Сообщения о просрочке
Ступень 1  [Ответственный ЖКХ ]  через [ 0] ч после срока  [вкл]  Получатели: Айгуль ✕, Получатель 2 ✕  [Пригласить]
Ступень 2  [Начальник отдела  ]  через [24] ч после срока  [вкл]  Получателей нет  [Пригласить]
Ступень 3  [                  ]  через [  ] ч              [выкл]
Выше последней включённой ступени сообщения не уходят.            [Сохранить]
```
- Без права изменения — только просмотр. «Пригласить» показывает ссылку (как `TelegramLinkCard`). «✕» спрашивает «Отключить {label} от ступени {N}?».
- Ошибки `validateLevels` — под строкой ступени до отправки.

- [ ] **Step 1:** в `scripts/testDirectionModules.mjs` проверка: ни один модуль не перечисляет `escalation` в `telegramInvites`, `waste_sites` по-прежнему перечисляет `carrier`. Красный.
- [ ] **Step 2:** реализация; зелёный; `npm run lint`.
- [ ] **Step 3:** локально `npm run dev`, демо-вход inspector (Қонаев) и akimat (Абай): сохранить 2 ступени, пригласить, отключить; скриншоты 1440 и 390 в `docs/superpowers/sdd/2026-11-30-p7-escalation/`.
- [ ] **Step 4:** commit `feat: overdue message levels in settings`.

### Task 5: История в карточке и подписи
**Files:** Modify `components/waste/WasteWorkspace.jsx` (`TaskCard` ~стр. 878, рядом с `task.escalated`), карточка проблемы в `components/voice/VoiceWorkspace.jsx`, `lib/server/situation.js` (подписи `task_overdue_escalates` / `problem_overdue_escalates`), `scripts/testSituation.mjs`.

- [ ] **Step 1:** тест в `testSituation.mjs`: запись с `details.level_name = 'Начальник отдела'` → подпись «Срок истёк, сообщено: Начальник отдела»; без `level_name` (старые записи) → прежняя подпись. Красный.
- [ ] **Step 2:** реализация; в карточке при `escalated_at` — список «30.11 18:00 — Ответственный ЖКХ (2 получателя)» из `getEscalationSteps`, пусто — ничего. Зелёный, lint.
- [ ] **Step 3:** скриншоты карточки с историей (демо-задание с просрочкой) 1440 и 390.
- [ ] **Step 4:** commit `feat: overdue message history on task and problem cards`.

### Task 6: Выкладка и отметка «готово»
- [ ] **Step 1:** `npm run test:all`, `npm run lint`, оба SQL-теста — зелёные.
- [ ] **Step 2:** миграции в живой базе (ведущий), выкладка `npm run deploy:public && npm run deploy:abai && npm run deploy:konaev`, затем `npm run smoke:live` и `npm run demo:check` — зелёные.
- [ ] **Step 3:** живая база: `select count(*) from escalation_levels where level = 1` = числу направлений; через 10 мин после выкладки в `telegram_outbox` нет всплеска новых строк.
- [ ] **Step 4:** в итоговой спецификации у П7 «Статус: готово (дата)» и строка «Проверено: …»; commit `docs: P7 escalation done`.
