# П4 «Ситуационный центр» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Руководство и акимат каждой территории видят в своём кабинете экран для показа: 6 показателей, карту, «Что горит сейчас», рейтинги и ленту событий — только настоящие цифры, обновление раз в минуту.

**Architecture:** Чистые функции расчёта `lib/server/situation.js` (по образцу `lib/server/publicStats.js`) над строками из базы; чтение — `lib/server/situationRead.js`; два запроса `/api/{voice|waste}/directions/<slug>/situation` с проверкой роли через существующие `resolveVoiceActor` / `resolveWasteActor`; экран — новый пункт `situation` в `lib/directions/modules.js` и общий компонент `components/directions/SituationScreen.jsx`, подключённый в `VoiceWorkspace` и `WasteWorkspace`.

**Tech Stack:** Next.js 16 через vinext (Cloudflare Workers), Supabase Postgres, `node scripts/*.mjs`, Playwright MCP.

**Spec:** `docs/superpowers/specs/2026-11-28-p4-situation-center-design.md`

## Global Constraints
- Доступ: только роли `leader` и `akimat`; API без входа 401, другая роль 403 (как у соседних запросов кабинета). Демо-роли — по правилам кабинета (на живом сайте не принимаются).
- Ответ API `Cache-Control: no-store`; без текстов обращений, адресов жителей, телефонов, chat_id, имён жителей (адрес площадки и названия служб — можно).
- «Закрыто без работ» (`dismissed`) не входит ни в «решено», ни в «открыто». Периоды: 7 дней (сравнение с предыдущими 7), 30 дней, 24 часа (сравнение с предыдущими 24). Средние — одна десятичная. Нет данных → `0` или `null` (проценты), никогда NaN/Infinity.
- Демо-данные входят по тому же правилу, что на карте кабинета; тогда `is_demo_included: true` и пометка «примеры».
- Экран: 1920×1080 без прокрутки, 1366×768 — прокрутка ниже карты допустима; автообновление 60 с; «Обновлено ЧЧ:ММ»; при ошибке сети старые данные + «Нет связи, данные на ЧЧ:ММ»; «Во весь экран» только при поддержке Fullscreen API.
- Дизайн: просто, нативно, сине-белый, панели 16px, кнопки 10px, системный шрифт; без «ИИ».
- База не меняется (если понадобится индекс — только миграцией).

## Rulings (отличия от текста спецификации)
- У площадок Қонаева нет ни района (`waste_sites` без района), ни закреплённого перевозчика (перевозчики — участники направления без привязки к площадкам). Поэтому для Қонаева вместо рейтингов «перевозчики» и «районы» — один рейтинг **«Площадки»**: до 10 площадок, хуже — выше (`overdue_tasks`, затем `overflow_reports_30d`), поля `{code, address, overflow_reports_30d, tasks_30d, overdue_tasks, on_time_pct}`. У `hot` поле `carrier` не выводится. Спецификация исправляется в Task 4.

## Review Focus
1. Пустая территория (нет проблем / площадок) → все показатели 0, проценты `null`, «Срочного нет», таблицы «Нет данных» — без падения экрана (Task 1, Task 3).
2. Проблема без района или без службы (старые/демо данные) → строка «Без района» / «Без службы», не теряется и не роняет расчёт (Task 1).
3. Запрос обновления падает посреди показа → экран не пустеет, старые данные + «Нет связи» (Task 3).
4. Роль сменили/отозвали, пока экран открыт → следующее обновление 403 → «Нет доступа», опрос остановлен (Task 3).
5. Событие журнала с неизвестным `rule` → «Событие системы», `details` не выводится (Task 1).

---

### Task 1: Расчёт
**Files:** Create `lib/server/situation.js`; Test `scripts/testSituation.mjs` (+ `test:all`).
**Interfaces — Produces:**
- `computeVoiceSituation({problems, appeals, services, districts, topics, events}, {now = Date.now()} = {}) → {kpi:{open, overdue, new_appeals_7d:{value, prev}, resolved_7d:{value, prev}, avg_days_30d, systemic}, hot:[{id, topic, district, service, overdue_days|due_in_days, appeal_count}], services:[{name, resolved_30d, on_time_pct, overdue, avg_days_30d}], districts:[{name, appeals_30d, open, overdue}], events:[{at, kind, text}]}`. Строки — как в таблицах `voice_problems` (status, due_at, resolved_at, created_at, appeal_count, service_id, district_id, topic_id), `voice_appeals` (created_at, district), справочники `voice_services/voice_districts/voice_topics`; как хранится `dismissed` — исполнитель находит по миграциям после 20261105130000.
- `computeWasteSituation({sites, tasks, reports, events}, {now}) → {kpi:{overflowing, tasks_open, tasks_overdue, closed_24h:{value, prev}, avg_close_hours_30d, on_time_pct_30d}, hot:[{site, address, overdue_hours|since_hours}], sites:[{code, address, overflow_reports_30d, tasks_30d, overdue_tasks, on_time_pct}], events}` (`waste_sites`, `waste_tasks`, `waste_status_reports`).
- `describeEvent(row) → {at, kind, text}` — подписи для известных `automation_log.rule` (исполнитель собирает список правил из миграций и кода), иначе «Событие системы»; `details` не выводится.
- Системная проблема — `appeal_count >= 5`; «в срок» — `resolved_at <= due_at` (площадки: `closed_at <= due_at`).
- [ ] Step 1: тесты на подставных данных: пустые входы → нули и `null`; 2 открытых (одна просрочена на 3 дня) → `open 2`, `overdue 1`, в `hot` просроченная первой с `overdue_days 3`; `dismissed` не в `open` и не в `resolved_7d`; решённые за 7 и за предыдущие 7 дней → `value/prev`; среднее по 2, 4, 6 дням → `4.0`; служба без решённых → `on_time_pct null`; проблема без района → «Без района»; рейтинг служб: больше просрочено — выше; `hot` ≤ 5; площадки: задание просрочено на 5 ч → `tasks_overdue 1`, `hot[0].overdue_hours 5`; переполненная без задания — после просроченных; `closed_24h` с `prev`; неизвестное правило → «Событие системы»; ни один ключ ответа (рекурсивно) не `body|phone|chat_id|user_name|description|details`. Step 2: красный. Step 3: реализация. Step 4: зелёный. Step 5: commit `feat: situation center figures`.

### Task 2: Чтение и API
**Files:** Create `lib/server/situationRead.js`, `app/api/voice/directions/[slug]/situation/route.js`, `app/api/waste/directions/[slug]/situation/route.js`; Modify `scripts/smokeLive.mjs` (оба запроса без входа → 401 на сайтах abai/konaev); Test `scripts/testSituationAccess.mjs` (+ `test:all`).
**Interfaces — Consumes:** Task 1. **Produces:**
- `SITUATION_ROLES = ['leader', 'akimat']`, `canSeeSituation(role) → boolean` (в `situationRead.js`).
- `readVoiceSituation(slug)` / `readWasteSituation(slug)` → результат Task 1 `& {updated_at, is_demo_included}` или `null` (неизвестное направление → 404). Чтение через service-клиент, как соседние репозитории кабинета (`lib/server/voiceRepository.js`, `lib/server/wasteRepository.js`); демо-правило — то же, что у данных карты кабинета; события — 20 последних `automation_log` направления; строки не старше 60 дней.
- Маршруты: актёр как в `app/api/waste/directions/[slug]/route.js` (`resolveWasteActor`) и голосовом аналоге (`resolveVoiceActor`); нет входа → 401, `!canSeeSituation(actor.role)` → 403; ответ `no-store`.
- [ ] Step 1: тест `canSeeSituation`: leader, akimat → true; operator, service, inspector, carrier, resident, undefined → false; проверки в smokeLive. Step 2: красный. Step 3: реализация. Step 4: зелёный; локально с демо-ролью leader → 200 и форма ответа, operator → 403 (как передаётся демо-роль — по `resolveDirectionActor`). Step 5: commit `feat: situation center API`.

### Task 3: Экран
**Files:** Modify `lib/directions/modules.js` (экран `situation`, `label: 'Ситуационный центр'`, `label_kk: 'Жағдай орталығы'`, `roles: ['akimat', 'leader']`, `ready: true` — в оба модуля), `components/directions/DirectionWorkspace.jsx` (иконка), `components/voice/VoiceWorkspace.jsx`, `components/waste/WasteWorkspace.jsx` (подключение тем же способом, что соседние экраны); Create `components/directions/SituationScreen.jsx` (+ при необходимости `SituationParts.jsx`); Test `scripts/testDirectionModules.mjs` (экран есть в обоих модулях, роли ровно `akimat, leader`).
**Interfaces — Consumes:** API Task 2; существующий компонент карты кабинета (экран `map`, все слои).
- Обновление: раз в 60 с, только при видимой вкладке (`document.visibilityState`); 401/403 → «Нет доступа», опрос остановлен; ошибка сети → прежние данные + «Нет связи, данные на ЧЧ:ММ».
- [ ] Step 1: тест модулей (красный) → регистрация → зелёный. Step 2: экран. Step 3: проверка браузером локально под демо-ролью leader (кабинеты abai и konaev): 1920×1080 без прокрутки, 1366×768; пустое состояние (подменой ответа, без записи в базу); под operator — «Нет доступа» и пункта меню нет; скриншоты в scratchpad. Step 4: `npm run test:all`, eslint 0 ошибок. Step 5: commit `feat: situation center screen`.

### Task 4: Сверка, выкладка, готово
**Files:** Create `scripts/verifySituationLive.mjs` (вызывает `readVoiceSituation('voice-abai')` и `readWasteSituation('waste-konaev')` на живой базе через `.env.local` и сравнивает каждую цифру `kpi`, первые строки `hot` и итоги рейтингов с независимыми SQL-подсчётами через service-клиент; печатает расхождения, код выхода 1 при любом); Modify спецификация П4 (рейтинг «Площадки» по Rulings), итоговая спецификация (П4 — «готово»).
- [ ] Step 1: `node --env-file=.env.local scripts/verifySituationLive.mjs` — всё совпадает. Step 2: `npm run test:all`, eslint 0 ошибок. Step 3: `deploy:public`, `deploy:abai`, `deploy:konaev`; `npm run smoke:live` — all passed (включая 401). Step 4: живые скриншоты требуют входа руководства — пароли демо-аккаунтов не читать; если входа нет, остаются скриншоты Task 3 и пометка, что живой вход проверит пользователь. Step 5: commit `test: situation center verified; P4 done`.
