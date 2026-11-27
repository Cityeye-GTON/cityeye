# П8 (жители) «Бот CityEye для жителей» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Житель приходит в бота по ссылке с сайта, один раз даёт согласие, подаёт обращение «Голоса района» с фото и точкой, получает номер `АБ-…`, следит за статусом, отвечает «Решено?» и ставит оценку 1–5 — на RU и KZ.

**Architecture:** Достраивается существующий сценарий `lib/telegram/voiceFlow.js` (тема → место → описание → проверка → отправка) и включается в webhook (`voice: true`). Согласие и шаг фото — отдельные модули `lib/telegram/consent.js`, `lib/telegram/photoStep.js`; выбор территории — `lib/telegram/residentEntry.js`. Номер и подписка — готовые `issueTicket` (`lib/server/publicTickets.js`) и `store.subscribeTicket`; оценка — новая функция базы `ticket_rate_by_chat`.

**Tech Stack:** Next.js 16 через vinext (Cloudflare Workers), Supabase Postgres (миграции), Telegram Bot API, `node scripts/*.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-27-p8-resident-bot-design.md`

## Global Constraints
- Территории: `abai` → `voice-abai`, `konaev` → `waste-konaev`. Обращения по площадкам — только через QR (`site_…`), как сейчас.
- Фото обязательно для тем «Дороги и тротуары», «Уличное освещение», «Мусор и благоустройство»; для остальных — кнопка «Без фото». Фото ≤ 10 МБ, только `image/*`.
- Согласие: один раз на чат для версии `CONSENT_VERSION = '2026-11-27'`; без согласия обращение не принимается.
- Лимиты: ≥ 30 с между обращениями одного чата (существующий `MIN_INTERVAL_MS`); ≤ 10 обращений с чата за 24 часа.
- Оценка 1–5 — только после ответа «Да», можно пропустить.
- Все новые тексты RU и KZ; без слова «ИИ».
- База только миграцией (файл + `apply_migration` с тем же SQL); функции `security definer`, `set search_path = public`, revoke public/anon/authenticated, grant service_role.
- Тесты не шлют реальных сообщений (подставные `tg`/`store`); демо-данные в Telegram не уходят; на живых данных обращений не создавать, кроме проверки Task 5 с удалением.
- Сценарии сотрудников, перевозчиков, приглашений, `site_…`, `t_…`, `voice_<slug>` не меняются.

## Rulings (отличия от текста спецификации)
- Спецификация называет оценку 1–5 «существующей `voice_rate_problem`» — это неверно: та функция хранит только да/нет. Оценка 1–5 — новая колонка `public_tickets.resident_score` и функция `ticket_rate_by_chat` (Task 1). Спецификация исправляется в Task 5.
- Обращение из бота с выданным номером не добавляет `voice_appeal_watchers` (подписка П2 уже сообщит о решении) — иначе житель получит два «Решено?». Без номера — как сейчас, через watcher.
- Ссылки `?start=abai` / `?start=konaev` добавляются к существующему `voice_<slug>`, который продолжает работать.
- Живая проверка (критерий 5 спецификации) — не через публичный webhook с выдуманным chat_id (бот упадёт на отправке в Telegram), а локальным скриптом: `handleTelegramUpdate` с настоящим store (живая база) и подставным `tg`.

## Review Focus
1. Житель с двумя путями уведомлений (старый `voice_ask_rating` / watcher и подписка П2) получает «Решено?» дважды → должен получать один раз (Task 4: тест на отсутствие watcher при выданном номере; исполнитель проверяет, кого опрашивает `voice_ask_rating`, и фиксирует вывод в отчёте; если он пишет владельцам обращений с номером — исключить их миграцией в Task 4).
2. Житель шлёт фото альбомом (несколько update с одним `media_group_id`) → берётся первое, остальные игнорируются без повторных вопросов (Task 3).
3. Посреди шага фото/согласия житель нажимает «Сменить территорию» или `/start` с другой ссылкой → черновик сбрасывается, без падения (Task 3).
4. Повторное нажатие старой кнопки «Согласен» / оценки → без дублей и ошибок (Task 1 идемпотентно, тесты Task 3/4).
5. Telegram не отдаёт файл (ошибка `getFile`/загрузки) → «Пришлите фото ещё раз», шаг тот же (Task 3).

---

### Task 1: База
**Files:** Create `supabase/migrations/20261128100000_resident_bot.sql`; Test `scripts/testResidentBotDb.sql` (DO-блок с откатом через исключение-метку, как `scripts/testTicketSubscriptionsDb.sql`).
**Interfaces — Produces:**
- Таблица `telegram_consents(chat_id bigint, version text, accepted_at timestamptz default now(), primary key (chat_id, version))`; RLS вкл., без политик; grant только service_role.
- `voice_topics.photo_required boolean not null default false`; `true` для трёх тем Global Constraints во всех направлениях.
- `telegram_sessions`: колонки `voice_photo_url text`, `resident_territory text check (resident_territory in ('abai','konaev'))`.
- `public_tickets.resident_score smallint check (resident_score between 1 and 5)`.
- `ticket_rate_by_chat(p_code text, p_chat_id bigint, p_score smallint) returns jsonb {code, score}`; P0002 — нет обращения или чат не подписан; P0001 — житель не ответил «Да» (`confirm_answer is not true`); 22023 — оценка вне 1–5. Повтор перезаписывает оценку.
- [ ] Step 1: SQL-тест: согласие вставляется, повтор `on conflict do nothing` не падает; `photo_required` true ровно у трёх тем Абая; оценка без «Да» → P0001; после `ticket_confirm(…, true)` и подписки → 4; повтор → 5; 0 и 6 → 22023; чужой чат → P0002; anon/authenticated не могут выполнить `ticket_rate_by_chat`. Step 2: красный. Step 3: миграция + `apply_migration`. Step 4: зелёный, после теста в базе ничего не осталось. Step 5: commit `feat: resident bot consents, photo rule and score`.

### Task 2: Хранилище и проверка территории
**Files:** Modify `lib/server/telegramStore.js`; Create `lib/server/territoryBounds.js`; Test `scripts/testTerritoryBounds.mjs` (+ `test:all`).
**Interfaces — Consumes:** Task 1. **Produces (методы store):**
- `hasConsent(chatId, version) → boolean`, `saveConsent(chatId, version) → void`.
- `topicNeedsPhoto(slug, topicId) → boolean` (через `getVoiceTopics`, который теперь читает `photo_required`).
- `countAppealsSince(chatId, sinceIso) → number` (по `voice_appeal_owners.created_at`).
- `setAppealPhoto(appealId, photoUrl) → void` (то же поле, что пишет сайт в `app/api/public/reports/route.js:148-151`).
- `issueAppealTicket(appealId) → {code, secret} | null` (обёртка `issueTicket('voice-abai', 'voice_appeal', id)`).
- `rateTicket(code, chatId, score) → {data} | {notFound} | {refused}` (по образцу `confirmTicketByChat`).
- `listMyTickets(chatId) → [{code, topic:{name, name_kk}, stage, due_at}]` — до 10 последних обращений чата с номером (`voice_appeal_owners` + `public_tickets.ref_id`); этап — тем же способом, что `/api/public/tickets` (исполнитель находит функцию этапа П2).
- `getSession` дополнительно читает `voice_photo_url`, `resident_territory`.
- `isInsideTerritory(slug, lat, lng, places) → boolean` в `territoryBounds.js`: если у сайта есть проверка границ — переиспользовать её; иначе рамка по координатам мест территории (тот же источник, что `/api/public/places`) с запасом 0,3°. `store.isInsideTerritory(slug, lat, lng)` читает места и вызывает её.
- [ ] Step 1: тест `isInsideTerritory`: Семей (50.41, 80.23) → true для `voice-abai`; Алматы (43.24, 76.89) → false; не-числа → false. Steps 2–4: красный → реализация → зелёный (методы store проверяются в Task 3–4 через подставной store и в Task 5 живьём). Step 5: commit.

### Task 3: Вход, согласие, фото, место
**Files:** Create `lib/telegram/residentEntry.js`, `lib/telegram/consent.js`, `lib/telegram/photoStep.js`; Modify `lib/telegram/bot.js`, `lib/telegram/voiceFlow.js`, `lib/telegram/deepLink.js` (разбор `abai`/`konaev`), `lib/telegram/menu.js` («Сменить территорию»), `app/api/telegram/webhook/route.js` (`voice: true`); Test `scripts/testResidentBot.mjs` (+ `test:all`; подставные `tg`/`store` по образцу `scripts/testTelegramBot.mjs`).
**Interfaces — Consumes:** Task 2. **Produces:** `CONSENT_VERSION`; шаги `voice_step`: `consent` → `topic` → `photo` → `place` → `details` → `confirm`; колбэки `cs:yes`, `cs:no`, `terr:abai`, `terr:konaev`, `vp:skip`.
- Шаг фото идёт после темы: `photo_required` → только фото; иначе фото или «Без фото».
- Место: точка вне территории → «Эта точка вне пилота» (и KZ), шаг `place` остаётся.
- [ ] Step 1: тесты (красные): `/start abai` без согласия → вопрос согласия со ссылкой `/privacy`; «Согласен» → `saveConsent` + выбор темы; повторный `/start abai` с согласием → сразу тема; согласие другой версии → спрашивает снова; «Не согласен» → меню, обращение не начато; `/start` и `/start zzz` → кнопки «Область Абай» / «Қонаев»; `terr:konaev` → текст про QR + «Мои обращения» + «Найти по номеру»; тема с `photo_required` + текст вместо фото → повтор просьбы; фото → `uploadPhoto` с самым крупным размером; `document` `application/pdf` → повтор; фото > 10 МБ → повтор; `downloadFile` бросает ошибку → повтор, шаг `photo`; альбом (2 фото с одним `media_group_id`) → одна загрузка; `vp:skip` у темы без требования → место; `vp:skip` у темы с требованием → отказ; точка Алматы → «вне пилота»; «Сменить территорию» посреди черновика → черновик очищен; у каждого ключа RU-текстов новых модулей есть KZ. Существующие `scripts/testTelegramBot.mjs` (`site_…`, `t_…`, `voice_…`, приглашения, перевозчики) остаются зелёными. Step 2: реализация. Step 3: зелёные `node scripts/testResidentBot.mjs` и `node scripts/testTelegramBot.mjs`. Step 4: commit `feat: resident bot entry, consent and photo`.

### Task 4: Отправка, номер, «Мои обращения», оценка
**Files:** Modify `lib/telegram/voiceFlow.js` (`submitDraft`, «Мои обращения»), `lib/telegram/ticketFlow.js` (после «Да» — оценка); Test `scripts/testResidentBot.mjs`.
**Interfaces — Consumes:** Tasks 2–3; ссылка статуса как у сайта (исполнитель сверяет формат с `components/tabs/ReportTab.jsx`). **Produces:** колбэки `ts:<latin>:<1..5>`, `ts:<latin>:skip`.
- Отправка: проверка 30 с и 10/сутки → `submitAppeal` → `setAppealPhoto` (если есть) → `issueAppealTicket` → `subscribeTicket(code, secret.slice(0, 8), chatId)`; ответ «Обращение принято. Номер АБ-0012» + ссылка на статус + кнопка «Мои обращения». Номер выдан → без `addVoiceWatcher`; не выдан → «Обращение принято» и `addVoiceWatcher`, как сейчас.
- [ ] Step 1: тесты (красные): отправка → номер в ответе, `subscribeTicket` с этим кодом и чатом, `addVoiceWatcher` не вызван, фото записано; `issueAppealTicket` → null → «Обращение принято» без номера, watcher добавлен; 11-е обращение за 24 ч → «Лимит на сегодня исчерпан», `submitAppeal` не вызван; повтор через 10 с → прежнее «слишком часто»; «Мои обращения» → номер, тема, этап, срок; пусто → «Обращений пока нет» + «Сообщить»; `tc:AB0012:y` → после подтверждения кнопки 1–5 и «Пропустить»; `ts:AB0012:4` → `rateTicket(…, 4)` и «Спасибо»; повторное нажатие → «Спасибо» без ошибки; `refused` → текст причины; `tc:…:n` → оценки нет; KZ-версии ответов. Step 2: реализация. Step 3: зелёные. Step 4: commit `feat: resident bot ticket numbers and score`.

### Task 5: Сайт, выкладка, проверка
**Files:** Modify `lib/telegram/deepLink.js` (`residentBotLink(territorySlug, botUsername) → string | null`: `?start=abai|konaev`, `null` без имени бота), `components/tabs/ReportTab.jsx` («Написать в Telegram» на форме и после подачи; имя из `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`), `app/about/page.jsx` (ссылка в разделе про бота), `scripts/smokeLive.mjs` (webhook без секрета → 401); Create `scripts/verifyResidentBotLive.mjs`; Modify спецификация П8 (оценка по Rulings), итоговая спецификация (П8 жители — «готово»).
- [ ] Step 1: тест `residentBotLink` в `scripts/testResidentBot.mjs`. Step 2: реализация; `npm run test:all`, eslint 0 ошибок. Step 3: скриншоты «Сообщить» и «О проекте» 1440/390 (локальная публичная сборка). Step 4: `deploy:public`, `deploy:abai`, `deploy:konaev`; `npm run smoke:live` — all passed.
- [ ] Step 5: `node --env-file=.env.local scripts/verifyResidentBotLive.mjs`: `handleTelegramUpdate` с настоящим store и подставным `tg`, chat_id = −999000001: `/start abai` → согласие → тема «Другое» → «Без фото» → точка Семея (50.41, 80.23) → текст «Проверка П8» → «Отправить»; проверяет в базе обращение (`source = telegram`), номер `АБ-…`, подписку; в `finally` удаляет обращение (и его проблему, если создана только им), номер, подписку, согласие, сессию и строки `telegram_outbox` этого chat_id; печатает «OK» и что осталось 0 строк. Step 6: commit `feat: resident bot links; P8 residents done`.
