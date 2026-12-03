# Как мы работаем вместе

Репозиторий: https://github.com/Cityeye-GTON/cityeye (закрытый).
Команда: @ak1dra (ведущий; функции сайта и бота с Claude Code), @XAHSeC (бэкенд, инфраструктура, домен, данные — `docs/team/xahsec-backend.md`), третий участник — добавить.
Все пишут код с Claude Code. Общие правила для Claude — `AGENTS.md`, сводка
проекта — `docs/project-brief.md`.

## 1. Первый запуск (Docker не нужен)
```
git clone https://github.com/Cityeye-GTON/cityeye.git
cd cityeye
nvm install            # Node 22 из .nvmrc
npm ci
# .env.local получить у ведущего лично (не через чат и не в git)
npm run dev            # локально
npm run test:all       # все проверки, ключи не нужны
```

## 2. Ветки — никто не пишет в `main` напрямую
- `main` — то, что выложено. Меняется только через Pull Request.
- Своя ветка на каждую задачу от свежего `main`:
  `git switch main && git pull && git switch -c <ник>/<задача>`
  (например `xahsec/p4-situation-center`).
- Маленькие PR, чаще — раз в день лучше, чем раз в неделю.
- Каждый день утром в своей ветке: `git fetch && git rebase origin/main`.
- Claude Code в начале работы: «прочитай docs/TEAM.md и AGENTS.md».

## 3. Кто что трогает (чтобы не мешать друг другу)
Задачи делим по подпроектам итоговой спецификации
(`docs/superpowers/specs/2026-11-24-cityeye-smart-city-design.md`), у каждого
свои папки. Общие файлы (`lib/server/telegramStore.js`, `lib/telegram/bot.js`,
`package.json`, `components/app/AppNavbar.jsx`) правим маленькими PR и
предупреждаем в чате команды.

| Область | Папки |
|---|---|
| Сайт жителей | `app/`, `components/app/`, `components/tabs/`, `lib/client/` |
| Кабинеты сотрудников | `app/d/`, `components/voice/`, `components/waste/`, `components/directions/` |
| Telegram-бот | `lib/telegram/`, `app/api/telegram/` |
| Инфраструктура и данные (@XAHSeC) | домен, `lib/site.js`, `app/api/health/`, `scripts/setTelegramWebhook.mjs`, `docs/ops/`, импорт данных |
| База | `supabase/migrations/` — применяем по очереди, договорившись в чате |

## 4. База данных
- Только миграции: новый файл `supabase/migrations/<ГГГГММДДЧЧММСС>_<что>.sql`
  с меткой времени на момент создания (не копировать чужие номера).
- В живую базу миграцию применяет **только ведущий**, после слияния PR.
- Функции `security definer`, `set search_path = public`, доступ только
  `service_role`; личные данные наружу не отдаются.

## 5. Выкладка
- Выкладывает **только ведущий** и только из `main`:
  `npm run deploy:public && npm run deploy:abai && npm run deploy:konaev`,
  затем `npm run smoke:live`.
- Сборка идёт из рабочей папки — перед выкладкой `git status` должен быть
  чистым.

## 6. Pull Request
- GitHub сам запускает `npm run lint`, `npm run test:all` и сборки всех трёх
  сайтов (вкладка Checks).
  Красный — не сливаем.
- Проверяет и сливает @ak1dra (`.github/CODEOWNERS`).
- Описание по шаблону: что сделано, как проверено, есть ли миграция.

## 7. Нельзя
- Коммитить `.env*`, ключи, токены, пароли. Ключ, попавший в чат или git,
  сразу отзывать.
- Отправлять реальные сообщения в Telegram из тестов; создавать обращения на
  живом сайте (кроме проверочных скриптов, которые за собой удаляют).
- Слово «ИИ» в интерфейсе.
