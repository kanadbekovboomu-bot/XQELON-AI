# XQELON AI — Этап 1: Фундамент

XQELON AI — модульная основа интеллектуальной экосистемы с будущим собственным ядром (AI Core), подключением внешних ИИ-провайдеров через официальные API, системой памяти и агентами.

На первом этапе реализован реальный рабочий фундамент без имитации ответов ИИ и без подключения платных сервисов.

---

## 1. Структура проекта

```text
.
├── src/                         # Frontend (React + TypeScript + Vite + Tailwind CSS)
│   ├── components/
│   │   ├── ArchitectureView.tsx # Инспектор фактического состояния AI Core и /api/health
│   │   ├── ChatView.tsx         # Рабочий экран чата (без фиктивных ответов ИИ)
│   │   ├── SettingsModal.tsx    # Настройки пользователя, темы, экспорт и очистка истории
│   │   ├── Sidebar.tsx          # Адаптивная боковая панель, поиск, история, переименование
│   │   └── XqelonLogo.tsx       # Векторный логотип XQELON AI
│   ├── hooks/
│   │   └── useTheme.ts          # Переключение светлой, тёмной и системной тем
│   ├── lib/
│   │   └── api.ts               # Типизированный REST API клиент
│   ├── App.tsx                  # Главный контейнер приложения
│   ├── index.css                # Tailwind CSS v4, темы и типографика
│   └── main.tsx                 # Точка входа React
├── backend/                     # Backend (Node.js + Express REST API)
│   ├── routes/
│   │   ├── architecture.ts      # GET /api/v1/architecture/ai-core
│   │   ├── conversations.ts     # CRUD /api/v1/conversations и сообщения
│   │   ├── health.ts            # GET /api/health и /api/v1/health
│   │   └── settings.ts          # GET / PATCH /api/v1/settings
│   ├── app.ts                   # Фабрика Express-приложения
│   ├── errors.ts                # Структурированная обработка ошибок (AppError)
│   └── runtime-helpers.ts       # Общие middleware для server.ts
├── shared/                      # Общие типы, константы и runtime-валидация
│   ├── constants.ts
│   ├── types.ts
│   └── validation.ts
├── database/                    # Конфигурация PostgreSQL, SQL-миграции и репозитории
│   ├── config.ts                # Чтение дискретных переменных PG_*
│   ├── migrations/
│   │   └── 001_initial_schema.sql
│   └── repositories/
│       ├── contracts.ts         # Интерфейс WorkspaceRepository
│       └── memory-repository.ts # Реализация в памяти для этапа 1
├── ai-core/                     # Основа интеллектуального ядра (без имитации)
│   ├── agents/contracts.ts      # Контракты AI Agents и инструментов
│   ├── memory/contracts.ts      # Контракты Memory System
│   ├── orchestration/contracts.ts # Планы single, failover и parallel
│   ├── providers/
│   │   ├── contracts.ts         # Интерфейсы внешних провайдеров
│   │   └── registry.ts          # Реестр запланированных провайдеров
│   ├── router/model-router.ts   # Базовый класс AIModelRouter
│   └── index.ts
├── security/                    # Контур безопасности backend
│   ├── env.ts                   # Загрузка CORS, rate limit и API-ключа из env
│   └── middleware.ts            # Заголовки, Request ID, CORS, rate limit, Bearer-проверка
├── documentation/
│   └── ARCHITECTURE.md          # Подробное описание архитектуры и дорожной карты
├── tests/                       # Автоматизированные тесты (node:test + tsx)
│   ├── ai-core.test.ts
│   ├── api.test.ts
│   ├── security.test.ts
│   └── validation.test.ts
├── server.ts                    # Точка входа Express + Vite middleware (порт 3000)
├── .env.example                 # Шаблон переменных окружения без секретов
├── .gitignore                   # Исключение секретов, сборок и логов из Git
└── package.json
```

> Каталог `src/` выступает модулем `frontend` для полной совместимости со стандартной конфигурацией Vite и среды предпросмотра.

---

## 2. Установка зависимостей

Требуется Node.js 20+.

```bash
npm install
```

---

## 3. Настройка переменных окружения

Скопируйте шаблон `.env.example` в `.env`:

```bash
cp .env.example .env
```

Основные группы переменных:

| Группа | Переменные | Назначение |
| --- | --- | --- |
| Сервер | `PORT`, `NODE_ENV`, `APP_URL`, `API_PREFIX`, `API_VERSION` | Порт и режим запуска Express |
| Безопасность | `ALLOWED_ORIGINS`, `XQELON_INTERNAL_API_KEY`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX_REQUESTS` | CORS, лимиты запросов и необязательная защита маршрутов |
| PostgreSQL (этап 2) | `PG_HOST`, `PG_PORT`, `PG_DATABASE`, `PG_USER`, `PG_PASSWORD`, `PG_SSL`, `PG_POOL_MAX`, `PG_CONNECTION_TIMEOUT_MS` | Дискретные параметры подключения к PostgreSQL |
| Внешние ИИ (этап 2+) | `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Ключи официальных API (хранятся только на сервере) |

Никогда не добавляйте префикс `VITE_` к секретам и не передавайте API-ключи во frontend.

---

## 4. Запуск frontend и backend

### Полный стек (backend + frontend через Vite middleware)

```bash
npm run dev
```

Сервер запускается на `http://localhost:3000`:
- UI доступен по адресу `/`
- Health-check: `GET /api/health`
- Версионированный REST API: `/api/v1/*`

### Только frontend (Vite dev server)

```bash
npm run dev:frontend
```

### Production-сборка и запуск

```bash
npm run build
NODE_ENV=production npm start
```

### Проверка типов и тесты

```bash
npm run lint
npm test
```

---

## 5. Настройка PostgreSQL (Этап 2 — основная БД)

PostgreSQL является **основной базой данных проекта**. Основной способ подключения — переменная окружения **`DATABASE_URL`** (прямая строка `postgres://` или `postgresql://`, например из Prisma Postgres). Альтернативный / локальный способ — дискретные переменные `PG_HOST`, `PG_PORT`, `PG_DATABASE`, `PG_USER`, `PG_PASSWORD`.

Для удалённых хостов (включая Prisma Postgres) SSL включается автоматически (`rejectUnauthorized: true`). Строки `prisma+postgres://` / `prisma://` (HTTP Accelerate) не поддерживаются драйвером `pg` — используйте прямую строку подключения PostgreSQL (`postgres://` / `postgresql://`).

В `NODE_ENV=production` незаметное переключение на временный Memory-режим **запрещено**: при отсутствии или ошибке `DATABASE_URL` / `PG_*` сервер сразу завершает запуск с понятным сообщением (без вывода секретов).

### Подключение живого PostgreSQL 15+ (Prisma Postgres / локальный сервер)

1. Добавьте серверный секрет `DATABASE_URL` (никогда не используйте префикс `VITE_`):
   - в Google AI Studio: панель Secrets → `DATABASE_URL`
   - локально: файл `.env` → `DATABASE_URL=postgresql://...`
   *(или заполните альтернативный набор `PG_HOST`, `PG_PORT`, `PG_DATABASE`, `PG_USER`, `PG_PASSWORD`)*
2. Проверьте подключение, примените миграции и проверьте статус схемы:

```bash
npm run db:check
npm run db:migrate
npm run db:status
```

Будут созданы и проиндексированы **12 таблиц** (миграции `001`–`004`): `users`, `user_profiles`, `sessions`, `password_reset_tokens`, `conversations`, `messages`, `user_settings`, `api_providers`, `system_logs`, `memory_entries`, `ai_routing_audit` и `schema_migrations`.

### Проверка готовности и сохранения после перезапуска

1. Проверьте `GET /api/health` (`database.mode === "postgresql"`, `connected: true`, `schemaReady: true`) и `GET /api/health/ready` (возвращает `200 OK`, либо `503` если БД недоступна или миграции не применены).
2. Зарегистрируйте пользователя, создайте разговор и отправьте сообщение.
3. Перезапустите сервер (`Ctrl+C` → `npm start` или `npm run dev`).
4. Обновите страницу в браузере: сессия (`HttpOnly` cookie), пользователь, список разговоров и сообщения должны сохраниться из PostgreSQL.

Пока переменные `PG_*` не заданы в `development`/`test`, сервер честно работает через временный репозиторий в памяти (`memory_until_pg_configured`) и выводит явное предупреждение при старте.

---

## 6. REST API (v1)

| Метод | Путь | Доступ | Назначение |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Открытый | Состояние сервера, PostgreSQL, auth и Hybrid Multi-AI |
| `GET` | `/api/v1/auth/bootstrap-status` | Открытый | Проверка, назначен ли аккаунт OWNER |
| `POST` | `/api/v1/auth/bootstrap-owner` | Однократно + ключ | Защищённое создание единственного `OWNER` |
| `POST` | `/api/v1/auth/register` | Открытый | Регистрация (всегда роль `USER`) |
| `POST` | `/api/v1/auth/login` | Открытый | Вход с защитой от перебора паролей и установкой `HttpOnly` cookie |
| `POST` | `/api/v1/auth/refresh` | Refresh cookie + CSRF | Атомарная ротация access/refresh-токенов |
| `POST` | `/api/v1/auth/logout` | Cookie / Сессия | Отзыв access и refresh сессий и очистка cookie |
| `GET` | `/api/v1/auth/me` | Сессия | Текущий пользователь и профиль |
| `POST` | `/api/v1/auth/forgot-password` | Открытый | Запрос одноразового токена восстановления |
| `POST` | `/api/v1/auth/reset-password` | Открытый | Смена пароля по токену и отзыв всех сессий |
| `GET` / `PATCH` | `/api/v1/profile` | Сессия | Профиль пользователя |
| `*` | `/api/v1/conversations` | Сессия | Изолированные разговоры и сообщения владельца |
| `GET` / `PATCH` | `/api/v1/settings` | Сессия | Личные настройки пользователя |
| `GET` | `/api/v1/admin/users` | `ADMIN` / `OWNER` | Список пользователей |
| `PATCH` | `/api/v1/admin/users/:id/role` | Только `OWNER` | Изменение роли `USER ↔ ADMIN` |
| `GET` | `/api/v1/admin/logs` | `ADMIN` / `OWNER` | Журнал `system_logs` |
| `GET` | `/api/v1/admin/providers` | `ADMIN` / `OWNER` | Реестр провайдеров Hybrid Multi-AI |
| `GET` | `/api/v1/architecture/ai-core` | Открытый | Фактическое состояние модулей AI Core |

---

## 7. Что работает сейчас и что требует настройки

### Реализовано и работает (Этап 2)
- Регистрация (`USER`), вход, выход, профили, восстановление пароля (бэкенд-поток с одноразовыми хешированными токенами) и одноразовая настройка `OWNER` (в `production` строго требует `XQELON_OWNER_SETUP_KEY`).
- Постоянные и защищённые сессии через `HttpOnly` cookies (`xqelon_sid`, `xqelon_rid`), автоматическая атомарная ротация refresh-токенов (`POST /api/v1/auth/refresh`), отсутствие секретных токенов в `localStorage`/`sessionStorage`.
- Многоуровневая защита от CSRF (`Origin`/`Referer` + `X-Requested-With: XQELON-AI` + double-submit `xqelon_csrf` / `X-CSRF-Token`).
- На HTTPS/в production cookie выставляются с флагами `HttpOnly; Secure; SameSite=None; Partitioned` (совместимо с iframe), на локальном HTTP — `SameSite=Lax`.
- Строгая изоляция разговоров, сообщений и настроек по `user_id` — пользователи не видят чужие данные.
- Система ролей `USER` / `ADMIN` / `OWNER` и панель управления пользователями, провайдерами и логами для `ADMIN` / `OWNER`.
- Хеширование паролей (`scrypt`), SHA-256 хеши сессий и refresh-токенов, блокировка перебора паролей, rate limiting, CORS и защитные HTTP-заголовки.
- Привязка Vite HMR WebSocket к общему `http.Server` в `server.ts` с автоматическим выбором `wss:443` за HTTPS reverse proxy (и `ws:<PORT>` локально).
- Архитектура **Hybrid Multi-AI** сохранена полностью (собственное ядро `xqelon-core` + официальные API Gemini, OpenAI, Anthropic).
- Настоящий слой PostgreSQL (`pg`, `pool.ts`, `migrate.ts`, `check.ts`, миграции `001`/`002`/`003`, параметризованный `PostgresWorkspaceRepository`).

### Требует дополнительной настройки
- Задать переменные `PG_HOST`, `PG_DATABASE`, `PG_USER`, `PG_PASSWORD` и выполнить `npm run db:migrate` для перехода на постоянное хранение в PostgreSQL.
- Задать `XQELON_OWNER_SETUP_KEY` перед развёртыванием в продакшн.
- Настроить `SMTP_*` для реальной отправки писем со ссылками восстановления пароля.
