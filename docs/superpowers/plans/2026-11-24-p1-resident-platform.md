# П1 «Сайт жителей как платформа» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Сайт жителей получает обзорную главную с цифрами за 30 дней, карту со слоями-галочками, страницу «О проекте» и новое меню.

**Architecture:** Расчёт цифр — чистая функция над теми же нормализованными записями, что отдаёт `readPublicReports` (`lib/server/publicReports.js`), плюс API `/api/public/stats`. Слои карты — чистый модуль `lib/client/mapLayers.js` (набор слоёв, разбор `?layers=`, принадлежность точки слою), который использует `MapPageClient`. Строка цифр — общий компонент для главной и карты.

**Tech Stack:** Next.js 16 через vinext (Cloudflare Workers), Supabase, тесты `node scripts/*.mjs`, Playwright для проверки.

**Spec:** `docs/superpowers/specs/2026-11-24-p1-resident-platform-design.md`

## Global Constraints
- Период 30 дней; сравнение с предыдущими 30 днями; «Среднее время решения» в днях с одной десятичной.
- «Закрыто без работ» (voice `dismissed`) не входит в «Решено» и в «В работе».
- API отдаёт только агрегаты и публичные поля: без текстов обращений, адресов жителей, персональных данных; неизвестная территория → 404; `Cache-Control: public, max-age=60`.
- Демо-данные входят в цифры только по тому же правилу, что и в `/api/public/reports`; тогда флаг `is_demo_included: true` и пометка «примеры».
- Id слоёв: `work`, `resolved`, `heat` (Голос района); `sites`, `tasks`, `heat` (площадки). По умолчанию вкл.: `work`; `sites`, `tasks`.
- Меню: Главная · Карта · Лента · Сообщить · Мои обращения · О проекте.
- Дизайн: просто, нативно, сине-белый, панели 16px, кнопки 10px, системный шрифт, без слов про «ИИ», без «Алматы», «кейсов», случайных чисел.
- Изменения базы только миграцией (в этом плане не ожидаются).

## Review Focus
1. Место без данных (новый населённый пункт, 0 проблем) → нули без «NaN»/«Infinity», сравнение скрыто (Task 1).
2. Прошлый период пуст → `prev` с нулями, на экране сравнение не показывается (Task 1, Task 4).
3. `?layers=` с мусором или пустой → набор по умолчанию, без ошибки (Task 3).
4. Сохранённые в браузере слои другой территории (`sites` при выбранном Абае) → игнорируются (Task 3).
5. Решённые без фото «после» не попадают в «Недавно решено»; блок скрыт при пустом списке (Task 1, Task 4).

---

### Task 1: Расчёт цифр
**Files:** Create `lib/server/publicStats.js`; Test `scripts/testPublicStats.mjs` (+ в `test:all`).
**Interfaces — Produces:**
- `computeStats(items, {now = Date.now(), periodDays = 30} = {}) → {period_days, resolved, in_work, avg_days, overdue, prev:{resolved, in_work, avg_days, overdue}, recent_resolved:[{id, topic, district, photo_after, days}]}` — `items` в форме записей `readPublicReports` (поля `status`, `created_at`, время закрытия, `due_at`, `overdue`, `category`, `district`, `completion_image_url`; исполнитель сверяет точные имена с `publicReports.js` и добавляет недостающее время закрытия в нормализацию, если его там нет).
- `readPublicStats(slug, placeId?) → stats & {is_demo_included}` — читает через `readPublicReports(slug)`, фильтрует по месту (тем же способом, что клиент фильтрует точки места; исполнитель находит его в `lib/client/territory.js`/`MapPageClient`) и вызывает `computeStats`. `null` для неизвестной территории.
- [ ] Step 1: тест на подставных данных: 3 решённых за 30 дней (2, 4, 6 дней) → `resolved 3`, `avg_days 4.0`; 1 решённая 40 дней назад → в `prev.resolved`; `dismissed` не считается; 2 открытых, одна с прошедшим `due_at` → `in_work 2`, `overdue 1`; пустой список → все нули, `avg_days 0`; `recent_resolved` ≤ 4, только с фото, новые первыми; ни один ключ ответа не `body|address|description|user_name|chat_id`.
- [ ] Step 2: красный. Step 3: реализация. Step 4: зелёный. Step 5: commit `feat: 30-day public stats calculation`.

### Task 2: API `/api/public/stats`
**Files:** Create `app/api/public/stats/route.js`; Modify `scripts/smokeLive.mjs` (проверки `/api/public/stats?territory=voice-abai` и `waste-konaev`: 200, числовые поля, нет запрещённых ключей; `?territory=nope` → 404).
**Interfaces — Consumes:** `readPublicStats`. **Produces:** `GET /api/public/stats?territory=&place=` → JSON спецификации.
- [ ] Step 1: добавить проверки в smokeLive (против `SMOKE_BASE`/локального сервера — как в скрипте). Step 2: локально красный. Step 3: маршрут (общий лимит запросов как у `/api/public/reports`, кэш 60 с). Step 4: локально зелёный. Step 5: commit.

### Task 3: Слои карты
**Files:** Create `lib/client/mapLayers.js`; Modify `components/app/MapPageClient.jsx` (вместо `MAP_LAYER_MODES` — галочки с числами; на телефоне за кнопкой «Слои»); Test `scripts/testMapLayers.mjs` (+ `test:all`).
**Interfaces — Produces:**
- `layersFor(kind) → [{id, label, defaultOn}]`, `kind` ∈ `voice|waste` (как определяется направление территории в `territory.js`).
- `parseLayers(search, kind) → Set<id>` — неизвестные id отброшены; пусто → по умолчанию.
- `readStoredLayers(kind, storage) / storeLayers(kind, set, storage)` — ключ `cityeye_layers_<kind>`.
- `layerOf(report, kind) → 'work'|'resolved'|'sites'|'tasks'|null` (решённые старше 30 дней → null).
- [ ] Step 1: тест: `parseLayers('?layers=work,heat','voice')` → {work, heat}; `'?layers=zzz'` → {work}; `'?layers=sites'` при `voice` → {work}; сохранённые слои другого вида игнорируются; `layerOf` для открытой/решённой/старой решённой. Steps 2–4. Step 5: проверка браузером локально: включение/выключение каждого слоя меняет точки, тепловая рисуется, число у галочки = числу точек; скриншоты 1440/390 в scratchpad. Step 6: commit.

### Task 4: Главная, меню, «О проекте»
**Files:** Create `components/app/StatsStrip.jsx` (`<StatsStrip stats compact?/>`), `components/app/HomeOverview.jsx`, `app/about/page.jsx`; Modify `app/page.jsx` (на сайте жителей — `HomeOverview`, иначе как было), `components/app/AppNavbar.jsx` (меню спецификации; «Сообщить» — отдельная синяя кнопка, на телефоне видна всегда), `components/app/MapPageClient.jsx` (компактная `StatsStrip` сверху), `lib/site.js` (`/`, `/about` в страницах сайта жителей; `SITE_HOME` = `/`), `scripts/testSitePaths.mjs`.
**Interfaces — Consumes:** API Task 2 (клиентский fetch с `territory` и `place` из `useTerritory`/`useCurrentPlace`); мини-карта показывает точки слоёв по умолчанию.
- [ ] Step 1: расширить `testSitePaths` (`/`, `/about` разрешены на сайте жителей). Steps 2–4: красный → реализация → зелёный.
- [ ] Step 5: главная по спецификации: 4 цифры с подписью «за 30 дней» и сравнением «↑/↓ N%» (скрыто, если прошлое значение 0), «Просрочено» красная при > 0; мини-карта + «Открыть карту»; «Недавно решено» (скрыт при пустом); «Как это работает» (3 шага) + «Сообщить о проблеме», «Найти обращение по номеру» → `/my`; пометка «примеры» при `is_demo_included`. «О проекте»: пять коротких разделов спецификации; контакты — как в `/privacy` («будут указаны после согласования»).
- [ ] Step 6: проверка браузером локально, скриншоты 1440/390 (главная обеих территорий, «О проекте», меню на телефоне). Step 7: commit.

### Task 5: Чистка, сверка с базой, выкладка
**Files:** Create `scripts/verifyPublicStatsLive.mjs` (сравнивает `/api/public/stats` и число точек по слоям из `/api/public/reports` живого сайта с SQL через service key для Абая: вся область и Семей; Қонаев); Modify найденные места с «Алматы», «кейсов», случайными числами на экранах `/`, `/map`, `/about`.
- [ ] Step 1: поиск и удаление следов хакатона на этих экранах. Step 2: `npm run test:all`, eslint 0 ошибок. Step 3: `deploy:public`, `deploy:abai`, `deploy:konaev`. Step 4: `node --env-file=.env.local scripts/verifyPublicStatsLive.mjs` — всё совпадает. Step 5: `npm run smoke:live` — all passed. Step 6: скриншоты живых экранов 1440/390. Step 7: отметить П1 «готово» в итоговой спецификации; commit.
