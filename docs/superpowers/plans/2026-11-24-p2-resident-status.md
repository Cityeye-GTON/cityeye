# П2 «Житель видит результат» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Житель получает короткий номер обращения, видит его статус по шагам, подтверждает «Решено?» и подписывается на обновления в Telegram.

**Architecture:** Номера и статусы живут в базе (таблица `public_tickets` и функции `ticket_*`, только service_role). Сайт жителей обращается к ним через `/api/public/tickets/*`; форма получает номер из `POST /api/public/reports`. Бот подписывает чат на номер и получает сообщения через существующую `telegram_outbox`.

**Tech Stack:** Next.js (vinext, Cloudflare Workers), Supabase Postgres (миграции через MCP + файл в `supabase/migrations`), скрипты-тесты `node scripts/*.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-24-p2-resident-status-design.md`

## Global Constraints
- Номер: `АБ-` для `voice-abai`, `КН-` для `waste-konaev`, 4 цифры с ведущими нулями, последовательно внутри территории.
- Ответы API без текста обращения, адреса жителя, chat_id, персональных данных.
- «Решено?» принимается один раз и только после статуса «решено»; «Нет» возвращает в работу и пишется в `automation_log`.
- Демо-данные не уходят в Telegram.
- В интерфейсе нет слов про «ИИ»; RU сейчас, KZ в П9.
- Изменения базы только миграцией; функции `revoke … from public, anon, authenticated; grant execute … to service_role`.

## Review Focus
1. Много выдач подряд в одной транзакции → разные номера (тест в Task 1).
2. Номер без секрета → только этап и дата, без службы/фото/комментариев (Task 2).
3. Неверный секрет → 404, а не «чужие подробности» (Task 2).
4. Повторное «Нет» или «Нет» до «решено» → отказ (Task 1, Task 2).
5. Старая ссылка после удаления демо → страница «Обращение не найдено» (Task 4).

---

### Task 1: База — номера, статус, подтверждение
**Files:** Create `supabase/migrations/20261125100000_public_tickets.sql`; Test `scripts/testTicketsDb.sql` (в транзакции с откатом через MCP).
**Interfaces — Produces:**
- `ticket_issue(p_territory text, p_kind text, p_ref_id uuid) returns jsonb {code, secret}`
- `ticket_status(p_code text, p_secret uuid) returns jsonb {code, kind, stage, steps:[{stage, at, note}], service, due_at, photo_after, can_confirm}`; при `p_secret` null — `{code, stage, updated_at}`.
- `ticket_confirm(p_code text, p_secret uuid, p_solved boolean) returns jsonb {stage}`.
- Этапы (`stage`): `received`, `grouped`, `assigned`, `in_progress`, `resolved`, `reopened`.
- [ ] Step 1: SQL-тест: две выдачи подряд → `АБ-0001`, `АБ-0002`; 50 выдач без дублей; статус без секрета не содержит `service`; `ticket_confirm` до «решено» → P0001; после «решено» «Нет» → `reopened`, повтор → ошибка.
- [ ] Step 2: тест падает (функций нет).
- [ ] Step 3: миграция: `ticket_counters(territory pk, last int)`, `public_tickets(code pk, secret uuid, territory, kind, ref_id, created_at, confirmed_at, confirm_answer, reopened_at)`; `ticket_issue` — `update … set last = last + 1 returning`; `ticket_status` собирает шаги из `voice_appeals/voice_problems/voice_problem_updates` или из отчётов и заданий площадок; `ticket_confirm` при «Нет»: проблема → `status='open'`, `due_at = now() + interval '7 days'`, запись в `voice_problem_updates` и `automation_log rule='resident_reopened'`; задание площадки → `status='open'`.
- [ ] Step 4: тест проходит, данных не остаётся.
- [ ] Step 5: commit `feat: ticket numbers, status and confirmation in the database`.

### Task 2: API
**Files:** Modify `app/api/public/reports/route.js` (вызов `ticket_issue` после создания); Create `app/api/public/tickets/[code]/route.js` (GET), `app/api/public/tickets/[code]/confirm/route.js` (POST); Test `scripts/testTicketsApi.mjs` (против локального сервера).
**Interfaces — Consumes:** Task 1. **Produces:** `POST /api/public/reports` → `{…, code, secret}`; `GET /api/public/tickets/:code?s=` → `ticket_status`; `POST …/confirm` `{s, solved}`.
- [ ] Step 1: тест: `code` соответствует `/^(АБ|КН)-\d{4}$/`; GET без `s` без ключей `service`, `photo_after`, `steps`; неверный `s` → 404; нигде нет `body`, `address`, `chat_id`.
- [ ] Step 2: падает. Step 3: реализовать (лимиты: GET 60/мин, confirm 10 за 10 мин). Step 4: проходит. Step 5: commit.

### Task 3: Форма — «Обращение принято» и «Мои обращения»
**Files:** Create `lib/client/myTickets.js` (`rememberTicket({code,secret})`, `readTickets()`, `ticketsLink(origin)`, `importTicketsFromHash()`; до 20 номеров, localStorage `cityeye_tickets`); Modify `components/tabs/ReportTab.jsx` (после отправки: номер, «Скопировать ссылку», «Мои обращения», «Подписаться в Telegram»); Test `scripts/testMyTickets.mjs`.
- [ ] Step 1: тест: 25 номеров → хранится 20 последних; ссылка `#t=АБ-0001.<secret>,…` разбирается обратно; мусор игнорируется. Steps 2–4: красный → реализация → зелёный. Step 5: commit.

### Task 4: Страница статуса, «Мои обращения», поиск
**Files:** Create `app/status/[code]/page.jsx`, `components/app/TicketStatus.jsx` (лента шагов, срок, служба, фото до/после, «Решено? Да/Нет» при `can_confirm`), `app/my/page.jsx` (список, перенос ссылкой, поле «Найти обращение»); Modify `components/app/AppNavbar.jsx` (пункт «Мои обращения»), `lib/site.js` (`/my` и префикс `/status/` в страницах сайта жителей).
- [ ] Step 1: проверка браузером: тестовое обращение → номер → `/status/<code>` показывает «Принято»; несуществующий номер → «Обращение не найдено»; скриншоты 1440 и 390. Step 2: commit.

### Task 5: Подписка в боте
**Files:** Create миграция `…_ticket_subscriptions.sql` (`ticket_subscriptions(code, chat_id, created_at)`; триггер на смену этапа → `telegram_outbox`, не для демо); Modify `lib/telegram/deepLink.js` (`t_<code>_<первые 8 символов secret>`), `lib/telegram/bot.js` (старт с номером: подписка и текущий этап; кнопки «Решено»/«Не решено» → `ticket_confirm`); Test `scripts/testTelegramBot.mjs`.
- [ ] Step 1: тесты бота: старт с номером подписывает и отвечает этапом; «Не решено» вызывает подтверждение; демо-номер не подписывается. Steps 2–4. Step 5: commit.

### Task 6: Сквозная проверка и выкладка
**Files:** Create `scripts/e2eTicketsLive.mjs` (живой сайт: фото → отправка для обеих территорий → статус → удаление тестовых данных через service_role и Storage API).
- [ ] Step 1: `npm run test:all`, lint без ошибок. Step 2: `deploy:public`, `deploy:abai`, `deploy:konaev`. Step 3: `node --env-file=.env.local scripts/e2eTicketsLive.mjs` проходит, остатков нет. Step 4: `npm run smoke:live` — all passed. Step 5: отметить П2 «готово» в итоговой спецификации, commit.
