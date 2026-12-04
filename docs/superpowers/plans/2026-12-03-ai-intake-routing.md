# ИИ: приём обращений в боте и распределение по службам — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Житель Абая пишет боту своими словами (текст или голос), модель предлагает тему/место/суть, оператор подтверждает тему (или через N часов она подтверждается сама), а служба определяется таблицей «тема + район → служба» с возможностью переадресации.

**Architecture:** База: у обращения появляется статус темы (`pending`/`confirmed`); логика присоединения к системной проблеме выносится в отдельную функцию, которую вызывают отправка, подтверждение оператором и правило «N часов». Модель (alem.ai, qwen3) вызывается только из бота через `lib/server/alemText.js`; ответ разбирается строго (тема только из списка). Правила служб и переадресация — функции базы + «Настройки»/карточка проблемы в кабинете.

**Tech Stack:** Next.js 16 через vinext (Cloudflare Workers), Supabase Postgres (миграции, pg_cron), Telegram-бот `lib/telegram/*`, `node scripts/*.mjs`, SQL-тесты одним DO-блоком с откатом.

**Spec:** `docs/superpowers/specs/2026-12-02-ai-intake-routing-design.md`

**Порядок важен:** задачи 1–4 нужны к показу 6 декабря (бот + очередь оператора); 5–6 (правила служб, переадресация) — после.

## Global Constraints
- Модель только предлагает; решает человек. Режим А (оператор подтверждает) по умолчанию; режим Б — настройка `topic_review_direct` (по умолчанию `false`); даже в режиме Б `confidence = 'low'` → оператору.
- Если оператор не проверил за `topic_review_hours` (по умолчанию 4, границы 1–48) — тема модели подтверждается сама, журнал `topic_auto_confirmed`.
- Модель не выбирает службу и срок. Служба: правило (тема, район) → иначе `voice_topics.service_id`. Срок — `deadline_days` выбранной службы, считается с создания проблемы.
- Текст и голос жителя — только alem.ai (`lib/server/alemText.js`, `speechToText` из `backend/src/alemServices.js`); Claude для этого не вызывать. Аудио не хранить, только расшифровку.
- Бот говорит только готовыми фразами; от модели — только тема/место/суть в карточке. Нет ответа модели за 60 с или ответ не разобран → обычные кнопки, текст жителя = «суть».
- Журнал (`automation_log`, по-русски): `ai_topic_suggested` (тема, confidence — без текста жителя), `topic_confirmed`, `topic_changed`, `topic_auto_confirmed`, `routing_rule_changed`, `problem_reassigned` (откуда, куда, причина).
- Нет слова «ИИ» в боте и кабинете. Кнопка бота: «Написать своими словами» / «Өз сөзіңізбен жазу».
- База только миграциями (файл + `apply_migration` тем же SQL); функции `security definer`, `set search_path = public`, revoke public/anon/authenticated, grant service_role.
- Демо (`is_demo`) — 0 строк в `telegram_outbox`. Тесты не шлют реальных сообщений и не зовут настоящую модель.
- Обращения с сайта: тему выбрал житель → сразу `confirmed`, модель не зовётся.
- Node 22 для сборки/выкладки (`export PATH=$HOME/.nvm/versions/node/v22.23.3/bin:$PATH`).

## Review Focus
1. Telegram повторно шлёт то же обновление, пока модель думает ~40 с → одна карточка и одно обращение, не два (Task 3: тест повтора при шаге `freetext_wait`).
2. Оператор подтверждает обращение, которое в ту же минуту подтвердило правило «N часов» → присоединение к проблеме ровно один раз (Task 1: тест двойного подтверждения).
3. Модель вернула id темы другого направления или выдуманный → `low`, тема пустая, путь по кнопкам (Task 2: тест).
4. Демо-обращение на проверке, подтверждённое автоматически → 0 строк в outbox (Task 1: тест).
5. Правило для района удалили, а проблема уже открыта → открытая проблема не меняет службу (Task 5: тест).

---

### Task 1: База — статус темы, подтверждение, правило N часов
**Files:** Create `supabase/migrations/20261203100000_voice_topic_review.sql`, `scripts/testVoiceTopicReviewDb.sql` (метка `VOICE_TOPIC_REVIEW_TEST_PASSED`, образец `scripts/testEscalationRulesDb.sql`; в списке ошибок `v_fail || 'текст'::text`).

**Interfaces — Produces:**
- `voice_appeals`: `topic_status text not null default 'confirmed' check in ('pending','confirmed')`, `topic_source text not null default 'resident' check in ('resident','model')`, `topic_confidence text null check in ('high','low')`, `topic_confirmed_at timestamptz null`.
- `voice_attach_appeal(p_appeal_id uuid) returns jsonb` — логика «присоединить к открытой проблеме / создать проблему», вынесенная без изменений из `voice_submit_appeal` (последняя версия — найти grep'ом по `function public.voice_submit_appeal`); возвращает то, что раньше возвращала эта часть.
- `voice_submit_appeal(…существующие параметры…, p_topic_source text default 'resident', p_topic_confidence text default null)`: `resident` → `confirmed` и сразу `voice_attach_appeal`; `model` → `pending`, если режим А или `confidence = 'low'`, иначе `confirmed` + attach; журнал `ai_topic_suggested` для `model`. Ответ функции прежний + `topic_status`.
- `voice_confirm_topic(p_appeal_id uuid, p_topic_id uuid, p_actor_role text, p_via_demo boolean) returns jsonb` — роли `operator`, `akimat`; только из `pending` (иначе `{already: true}` без изменений); тема только этого направления; ставит тему, `confirmed`, `topic_confirmed_at = now()`, вызывает attach; журнал `topic_confirmed` или `topic_changed`.
- `voice_auto_confirm_topics() returns integer` — `pending` старше `topic_review_hours` → `confirmed` + attach, журнал `topic_auto_confirmed`; `for update skip locked`; cron `voice-topic-review` каждые 5 мин.
- `direction_update_settings`: в белый список `topic_review_direct` (boolean) и `topic_review_hours` (1–48), только для `district_voice`.

- [ ] **Step 1: SQL-тест:** сайт (`resident`) — сразу confirmed и присоединён как раньше; `model` в режиме А → pending, нет присоединения, нет новой проблемы даже при пороге; confirm → присоединение; confirm с другой темой → `topic_changed`; второй confirm → `{already:true}`, `appeal_count` не вырос; режим Б + high → сразу confirmed; режим Б + low → pending; auto-confirm: pending старше 4 ч → confirmed + присоединён, моложе — нет; auto-confirm и затем confirm → одно присоединение; роль `service` на confirm → 42501; чужая тема → P0001; демо pending → auto → 0 строк outbox; `topic_review_hours = 49` → ошибка; anon/authenticated не выполняют новые функции.
- [ ] **Step 2:** красный (Supabase `execute_sql`, проект `dvwfjpqbnusjegwtpyau`).
- [ ] **Step 3:** миграция + `apply_migration`; прежние SQL-тесты голоса (grep `scripts/*Db.sql` про voice/resident) остаются зелёными.
- [ ] **Step 4:** зелёный, `npm run test:all`.
- [ ] **Step 5:** commit `feat: appeals with a suggested topic wait for an operator`.

### Task 2: Разбор свободного текста
**Files:** Create `lib/voice/intake.js`, `lib/server/voiceIntake.js`, `scripts/testVoiceIntake.mjs` (+ в `test:all`).

**Interfaces — Produces:**
- `buildIntakeMessages(text: string, topics: {id,name,name_kk}[], lang: 'ru'|'kk') -> {role,content}[]` — просит строго JSON `{"topic_id": "...|null", "address": "...|null", "summary": "...", "confidence": "high|low"}`; только темы из списка; без советов.
- `parseIntake(raw: string|null, topics) -> { topicId: string|null, address: string|null, summary: string|null, confidence: 'high'|'low' }` — убирает `<think>`, берёт первый JSON-объект; `topic_id` не из списка → `topicId: null, confidence: 'low'`; пустой/битый ответ → всё null + `low`; `summary` ≤ 300 символов, `address` ≤ 200; лишние поля отбрасываются.
- `suggestIntake({ text, topics, lang }) -> Promise<ParsedIntake>` (server) — `alemText(buildIntakeMessages(...), { maxTokens: 4000, timeoutMs: 60_000 })` → `parseIntake`.
- `transcribeVoice(buffer: ArrayBuffer, filename: string) -> Promise<string|null>` (server) — `speechToText` из `backend/src/alemServices.js`; ошибка/пусто → null.

- [ ] **Step 1: тест** `testVoiceIntake.mjs`: правильный JSON → поля; JSON внутри `<think>…</think>` и текста → разобран; чужой topic_id → `null`+`low`; `null`/`'не JSON'` → `low`, всё null; summary 400 символов → 300; поле `service` в ответе отброшено; `buildIntakeMessages(…,'kk')` содержит темы с `name_kk`.
- [ ] **Step 2:** красный. **Step 3:** реализация. **Step 4:** зелёный, lint.
- [ ] **Step 5:** commit `feat: read a resident's own words into topic, place and summary`.

### Task 3: Бот — «Написать своими словами»
**Files:** Create `lib/telegram/freeTextFlow.js`; Modify `lib/telegram/voiceFlow.js` (кнопка в начале «Голоса района», «Исправить» → обычные шаги с заполненными полями), `lib/telegram/bot.js` (маршрут нового шага и голосовых), `lib/telegram/menu.js` при необходимости, `lib/server/telegramStore.js` (поля сессии), `app/api/telegram/webhook/route.js` (долгая работа после ответа webhook'у — `after()` из `next/server`, если vinext его поддерживает на Workers; иначе сразу ответить жителю «Читаю ваше сообщение…», выполнить в том же запросе и защититься от повтора, см. Review Focus 1); `scripts/testResidentBot.mjs` (подставные `suggestIntake`/`transcribeVoice` через deps).

**Interfaces:**
- Consumes: `suggestIntake`, `transcribeVoice` (Task 2); `voice_submit_appeal(..., p_topic_source, p_topic_confidence)` (Task 1) через store.
- Сессия: `voice_step` новые значения `freetext` (ждём текст/голос), `freetext_wait` (модель думает), `freetext_card` (карточка показана); поля `voice_topic_id`, `voice_address`, `voice_body`, `voice_topic_confidence` (новые поля сессии — миграцией, если сессия в таблице).
- Тексты RU/KK: кнопка «Написать своими словами» / «Өз сөзіңізбен жазу»; «Опишите проблему своими словами или отправьте голосовое.»; «Читаю ваше сообщение…»; карточка «Я понял так:\nТема: …\nМесто: … (или «не указано»)\nСуть: …» с кнопками «Верно, отправить» / «Исправить»; «Не удалось разобрать сообщение. Выберите тему кнопкой.»; «Не удалось распознать голос. Напишите, пожалуйста, текстом.»; после отправки при `pending`: «Принято. Номер … Тему проверит сотрудник.». Тон и KK — как в `voiceFlow.js`.

- [ ] **Step 1: тесты бота** (подставная модель, без сети): текст → «Читаю…» затем карточка; «Верно» → фото (если тема требует) → место (если нет адреса/района) → отправка с `p_topic_source='model'`; «Исправить» → выбор темы кнопками, суть сохранена; модель вернула `low`/null → «Не удалось разобрать…» и кнопки тем, суть = текст жителя; голос → расшифровка → карточка; голос не распознан → просьба написать; повтор того же сообщения при `freetext_wait` → вторая карточка не создаётся; язык kk → тексты на казахском; согласие спрашивается первым, если не дано.
- [ ] **Step 2:** красный. **Step 3:** реализация. **Step 4:** зелёный, `npm run test:all`, lint.
- [ ] **Step 5:** commit `feat: residents can describe a problem in their own words`.

### Task 4: Кабинет — очередь «Проверить тему» и настройки
**Files:** Create `app/api/voice/directions/[slug]/topic-review/route.js`, `components/voice/TopicReview.jsx`; Modify экран обращений в `components/voice/VoiceWorkspace.jsx`, экран настроек Абая (поля `topic_review_direct`, `topic_review_hours`), `lib/client/api.js`, `lib/i18n/staffMessages.js` (RU/KK).

**Interfaces:**
- Route: `GET` → `{ appeals: [{id, code, created_at, body, address, district, topic_id, topic_confidence, photo_url}] }` — `pending` этого направления, старые сверху; `POST { appealId, topicId }` → `voice_confirm_topic`. Роли `operator`, `akimat`; rate limit `voice-topic-review` 30/60 с; ошибки через `respondToRule`.
- Client: `getTopicReview(slug, role)`, `confirmAppealTopic(slug, appealId, topicId, role)`.
- Вид: строка на обращение — время, текст жителя, место/район, список тем с предложенной выбранной, кнопка «Подтвердить»; подпись «Предложено автоматически», при `low` — «Не уверен»; счётчик «Проверить тему (N)». Настройки: «Отправлять в службу сразу, без проверки» и «Через сколько часов отправлять без проверки: [4] ч».
- [ ] **Step 1:** тест (`scripts/testTopicReview.mjs` в `test:all`) на чистые функции очереди (сортировка, подписи) и равенство ключей RU/KK. Красный.
- [ ] **Step 2:** реализация, зелёный, lint, `npm run test:all`.
- [ ] **Step 3:** локально `npm run dev` (Node 22), скриншоты очереди 1440/390 в `.superpowers/sdd/2026-12-03-ai-intake-routing/` (не коммитить). Живую базу не менять, кроме демо-направления, и вернуть как было.
- [ ] **Step 4:** commit `feat: operators confirm suggested topics`.

### Task 5: Правила «тема + район → служба» (П6)
**Files:** Create `supabase/migrations/20261203100100_voice_routing_rules.sql`, `scripts/testVoiceRoutingDb.sql` (метка `VOICE_ROUTING_TEST_PASSED`), `app/api/voice/directions/[slug]/routing/route.js`, `components/voice/RoutingRules.jsx`; Modify настройки Абая, `lib/client/api.js`, i18n.

**Interfaces — Produces:**
- table `voice_routing_rules(direction_id, topic_id, district_id, service_id, updated_at, primary key (direction_id, topic_id, district_id))`; тема/район/служба — того же направления (проверка в функции).
- `voice_service_for(p_direction_id uuid, p_topic_id uuid, p_district_id uuid) returns uuid` — правило, иначе `voice_topics.service_id`; район null → служба темы.
- `voice_attach_appeal` (Task 1) при создании проблемы берёт службу и срок через `voice_service_for`.
- `voice_routing_set_rule(p_direction_slug, p_topic_id, p_district_id, p_service_id /* null = удалить */, p_actor_role, p_via_demo) returns jsonb` — роль `akimat`; журнал `routing_rule_changed`.
- Route `GET` → `{ rules, topics, districts, services }`; `PUT {topicId, districtId, serviceId|null}`.
- Вид: таблица «Кому передавать»: строки — темы, колонки — районы; ячейка — служба (по умолчанию — служба темы, серым).

- [ ] **Step 1: SQL-тест:** без правила → служба темы; правило (тема, район) → новая проблема у службы правила со сроком её `deadline_days`; район null → служба темы; служба другого направления → P0001; роль `operator` → 42501; изменение/удаление правила не меняет открытую проблему; после удаления новые проблемы — у службы темы; журнал `routing_rule_changed`.
- [ ] **Step 2:** красный. **Step 3:** миграция + apply + UI. **Step 4:** зелёный, `test:all`, lint.
- [ ] **Step 5:** commit `feat: route problems by topic and district`.

### Task 6: Переадресация проблемы
**Files:** Create `supabase/migrations/20261203100200_voice_reassign.sql`, `scripts/testVoiceReassignDb.sql` (метка `VOICE_REASSIGN_TEST_PASSED`); Modify карточка проблемы (`components/voice/ProblemViews.jsx`), route действий проблемы (найти, где кабинет вызывает `voice_resolve_problem`, и добавить рядом), `lib/client/api.js`, i18n.

**Interfaces — Produces:** `voice_reassign_problem(p_problem_id uuid, p_service_id uuid, p_reason text, p_actor_role text, p_via_demo boolean) returns jsonb` — роли `operator`, `akimat`; причина 3–300 символов; служба того же направления и не текущая; только `status = 'open'`; `due_at`, `escalated_at`, `escalation_cycle` не меняются; журнал `problem_reassigned` `{from, to, reason}`. В карточке: «Передать другой службе» → выбор службы + причина.

- [ ] **Step 1: SQL-тест:** переадресация меняет `service_id`, не меняет `due_at`/эскалацию; без причины → P0001; та же служба → P0001; закрытая проблема → P0001; роль `service` → 42501; новое обращение рядом присоединяется к этой проблеме; журнал с причиной.
- [ ] **Step 2:** красный. **Step 3:** миграция + apply + UI. **Step 4:** зелёный, `test:all`, lint.
- [ ] **Step 5:** commit `feat: hand a problem to another service with a reason`.

### Task 7: Выкладка и отметка «готово»
- [ ] **Step 1:** `npm run test:all`, lint, SQL-тесты задач 1, 5, 6 и прежние голосовые — зелёные.
- [ ] **Step 2:** секреты `ALEM_API_KEY` и `ALEM_STT_API_KEY` на воркере, где живёт webhook бота (`cityeye`): `wrangler secret put … --name cityeye`, значение из `.env.local` через stdin, не печатать. Выкладка трёх сайтов (Node 22), `smoke:live`.
- [ ] **Step 3:** живая проверка бота на демо-направлении: текст RU, текст KK, голосовое → карточка → отправка → обращение в очереди оператора → «Подтвердить» → в проблеме. Через 10 мин — нет всплеска в `telegram_outbox`.
- [ ] **Step 4:** в итоговой спецификации у П6 «Статус» и «Проверено»; commit `docs: AI intake and routing deployed`.
