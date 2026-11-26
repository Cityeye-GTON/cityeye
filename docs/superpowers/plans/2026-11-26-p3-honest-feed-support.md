# П3 «Честная лента и Поддержать» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Лента жителей показывает только реальные данные выбранного места, а жители могут поддержать проблему «Голоса района» одним голосом с браузера; сотрудники видят число поддержек.

**Architecture:** Голоса — таблица `voice_problem_supports` и функция `voice_support_toggle` (service_role), вызываемая из `POST /api/public/problems/[id]/support`; `support_count` добавляется в публичные записи и в данные кабинета. Лента переписывается на реальные поля с общим фильтром места `lib/placeFilter.js`; кнопка — общий компонент для ленты и карточки карты.

**Tech Stack:** Next.js 16 через vinext (Cloudflare Workers), Supabase Postgres (миграции), `node scripts/*.mjs`, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-26-p3-honest-feed-support-design.md`

## Global Constraints
- Только Голос района (`voice-abai`); для площадок кнопки нет.
- Один голос на проблему с идентификатора браузера и один с адреса за сутки; ≤ 20 голосов с адреса в час; закрытые (`resolved`, `dismissed`) поддержать нельзя.
- В базе только хэши (sha-256 с серверной солью `SUPPORT_SALT`, при отсутствии — существующий серверный секрет проекта) — ни адресов, ни идентификаторов в открытом виде; в ответах API хэшей и идентификаторов нет.
- «Поддержать» не меняет очередь, сортировку и сроки.
- Изменения базы только миграцией; функции `security definer`, `set search_path = public`, revoke public/anon/authenticated, grant service_role.
- Тексты: «Поддержать», «Вы поддержали», «Поддержали: N», «Обращений жителей: N», «Пример», «Здесь пока нет обращений». Без «ИИ», «кейс», «Совместно».
- Дизайн: просто, сине-белый, панели 16px, кнопки 10px.

## Review Focus
1. Двойной клик / два запроса одновременно → один голос, счётчик +1 (Task 1: уникальный индекс).
2. Снятие голоса, которого нет → без ошибки, счётчик не уходит в минус (Task 1).
3. localStorage недоступен → кнопка работает в рамках страницы, без падения (Task 3).
4. Проблема закрылась, пока страница открыта → 409, кнопка показывает «Проблема решена», без падения (Task 2, Task 3).
5. Лента пустая для места → «Здесь пока нет обращений» + «Сообщить» (Task 3).

---

### Task 1: База — голоса
**Files:** Create `supabase/migrations/20261127100000_voice_problem_supports.sql`; Test `scripts/testVoiceSupportsDb.sql` (DO-блок с откатом через исключение-метку).
**Interfaces — Produces:**
- Таблица `voice_problem_supports(problem_id uuid, supporter_hash text, ip_hash text, created_at timestamptz)`; уникальность `(problem_id, supporter_hash)`; RLS вкл., без политик.
- `voice_support_toggle(p_problem_id uuid, p_supporter_hash text, p_ip_hash text, p_on boolean) returns jsonb {support_count int, supported boolean}`; ошибки: P0002 нет проблемы, P0001 проблема закрыта, P0003 лимит (адрес: уже голосовал за эту проблему за сутки или ≥ 20 за час).
- `voice_support_counts(p_problem_ids uuid[]) returns table(problem_id uuid, support_count int)`.
- [ ] Step 1: SQL-тест: голос → 1; повтор с тем же браузером → 1; с другим браузером, тем же адресом в те же сутки → P0003; 21-й с адреса за час → P0003; снятие → 0; снятие несуществующего → 0 без ошибки; закрытая проблема → P0001; гранты только service_role. Step 2: красный. Step 3: миграция (+ apply_migration). Step 4: зелёный, ничего не осталось. Step 5: commit `feat: voice problem supports in the database`.

### Task 2: API и кабинет
**Files:** Create `app/api/public/problems/[id]/support/route.js`; Modify `lib/server/publicReports.js` (поле `support_count` у записей голоса района через `voice_support_counts`), кабинет: `components/voice/ProblemViews.jsx` (+ источник данных кабинета, найти по `appeal_count`) — «Поддержали: N»; `scripts/smokeLive.mjs` (несуществующая проблема → 404, мусорное тело → 400); Test `scripts/testSupportApi.mjs` (против локального сервера, создаёт демо-проблему через service key и удаляет её).
**Interfaces — Consumes:** Task 1. **Produces:** `POST /api/public/problems/:id/support` `{supporter: uuid, on: boolean}` → `{support_count, supported}`; 400 / 404 / 409 / 429; `support_count` в `/api/public/reports`.
- [ ] Step 1: тест: голос → 1, повтор → 1, снятие → 0, неверный uuid → 400, закрытая → 409; в ответах нет ключей `supporter`, `ip`, `hash`. Steps 2–4. Step 5: скриншот кабинета с «Поддержали: N» (локальная сборка кабинета Абая, демо-проблема). Step 6: commit.

### Task 3: Честная лента и кнопка
**Files:** Create `lib/client/supporter.js` (`supporterId(storage)` — uuid в `cityeye_supporter`, при недоступном хранилище — uuid на время страницы; `supportedSet(storage)` / `rememberSupport(id, on, storage)` — `cityeye_supported`), `components/app/SupportButton.jsx`; Modify `components/tabs/FeedTab.jsx` (переписать на реальные поля, фильтры Все · В работе · Решено · Просрочено, фильтр места `lib/placeFilter.js`, пустое состояние, убрать лайки/комментарии/`hashCount`/«кейс»/«Совместно»), карточка точки в `components/app/MapPageClient.jsx` (кнопка); Test `scripts/testSupporter.mjs` и `scripts/testFeedHonest.mjs` (поиск запрещённых строк и `Math.random`/`hashCount` в коде ленты) — оба в `test:all`.
- [ ] Step 1: тесты (красные). Step 2: реализация. Step 3: зелёные. Step 4: проверка браузером локально (публичная сборка): лента Семей = точки карты Семей; кнопка ставит и снимает голос (на демо-проблеме, потом голоса удалить); скриншоты 1440/390. Step 5: commit.

### Task 4: Выкладка и проверка
- [ ] Step 1: `npm run test:all`, eslint 0 ошибок. Step 2: `deploy:public`, `deploy:abai`, `deploy:konaev`. Step 3: `npm run smoke:live` — all passed; `verifyPublicStatsLive.mjs` — совпадает. Step 4: живые скриншоты ленты (Семей, Вся область, Қонаев) и кабинета. Step 5: сверка: проблемы в ленте = точки на карте для Семей (живой API). Step 6: отметить П3 «готово» в итоговой спецификации; commit.
