/**
 * Single source of truth for the 12-stage XQELON AI development roadmap.
 * Strictly honest status tracking: Stage 1 is completed; Stage 2 is active (in_progress)
 * awaiting external PostgreSQL credentials and SMTP configuration; Stages 3–12 are planned.
 */

export type RoadmapStageStatus = 'completed' | 'in_progress' | 'planned';

export interface RoadmapStage {
  number: number;
  title: string;
  shortTitle: string;
  status: RoadmapStageStatus;
  summary: string;
  deliverables: string[];
  modules: string[];
}

export const CURRENT_STAGE_NUMBER = 6;

export const ROADMAP_STAGES: ReadonlyArray<RoadmapStage> = [
  {
    number: 1,
    title: 'Фундамент',
    shortTitle: 'Фундамент',
    status: 'completed',
    summary:
      'Базовая модульная архитектура XQELON AI, адаптивный интерфейс, версионированный Express REST API, контур безопасности, SQL-схема PostgreSQL и автоматизированные тесты.',
    deliverables: [
      'Модульная структура: frontend (src/), backend/, shared/, database/, ai-core/, security/, documentation/, tests/',
      'Интерфейс XQELON AI со светлой, тёмной и системной темами, историей чатов и настройками',
      'REST API /api/health и /api/v1/* с валидацией данных и обработкой ошибок',
      'Контракты AI Core без имитации ответов и конфигурация PostgreSQL',
      'Документация README на русском языке и автотесты модулей',
    ],
    modules: ['src/', 'backend/', 'shared/', 'database/', 'ai-core/', 'security/', 'tests/'],
  },
  {
    number: 2,
    title: 'Backend, PostgreSQL и авторизация',
    shortTitle: 'DB и Auth',
    status: 'completed',
    summary:
      'Серверная инфраструктура, реальная PostgreSQL 17.2 (Prisma Postgres через DATABASE_URL + SSL), миграции 001–004, авторизация scrypt, HttpOnly cookie-сессии с refresh-ротацией, CSRF и роли USER/ADMIN/OWNER.',
    deliverables: [
      'Драйвер pg, пул подключений, DATABASE_URL (SSL) + резервный PG_* и параметризованный PostgresWorkspaceRepository',
      'Регистрация, вход, выход, профили, восстановление доступа и одноразовая настройка OWNER',
      'HttpOnly/SameSite/Partitioned cookie-сессии, ротация refresh-токенов и защита от CSRF',
      'Изоляция разговоров и настроек по user_id и RBAC-доступ для USER / ADMIN / OWNER',
      'Rate limiting, блокировка после неудачных попыток входа и системные логи без секретов',
    ],
    modules: ['database/', 'security/', 'backend/', 'src/'],
  },
  {
    number: 3,
    title: 'Собственное ядро AI Core',
    shortTitle: 'Own AI Core',
    status: 'completed',
    summary:
      'Детерминированное центральное ядро координации XQELON AI (без собственной обученной LLM и без вызовов платных API): анализ запросов, планирование подзадач, оркестратор, очередь/таймауты/ретраи, checkpoint и подтверждение человека.',
    deliverables: [
      'Request Understanding: намерение, сложность, контекст, инструменты, флаг внешнего ИИ и оценка риска',
      'Task Planner (DAG) с проверкой ацикличности, зависимостями и волнами выполнения',
      'AI Orchestrator и Task Execution Engine с очередью, таймаутами, retry, checkpoint и отменой',
      'Human Approval Gate для опасных, финансовых и необратимых действий',
      'Миграция 005 PostgreSQL (6 таблиц AI Core), защищённый REST API и интерфейс управления задачами',
    ],
    modules: ['ai-core/', 'database/', 'backend/', 'src/'],
  },
  {
    number: 4,
    title: 'AI Model Router и провайдеры',
    shortTitle: 'Model Router',
    status: 'completed',
    summary:
      'Расширяемая архитектура провайдеров (Gemini, OpenAI, Anthropic, Custom), реестр возможностей, умная маршрутизация, fallback, контроль лимитов и расходов. Интегрирован в AIOrchestrator (external_ai_bridge) строго в mock_dry_run режиме.',
    deliverables: [
      'Единый интерфейс провайдеров и отдельные адаптеры (Gemini, OpenAI, Anthropic, Custom) на mock-ответах',
      'Model Capability Registry (текст, код, анализ, документы, изображения, видео, аудио, мультимодальность)',
      'Model Router с выбором модели по возможностям, сложности, доступности и лимитам',
      'Fallback-система с таймаутами, защитой от небезопасных повторов и аудитом с task_id',
      'Миграции 006–007 PostgreSQL (ai_models, ai_routing_policies, ai_usage_records + расширение api_providers и ai_routing_audit)',
    ],
    modules: ['ai-core/providers/', 'ai-core/router/', 'database/', 'backend/', 'src/'],
  },
  {
    number: 5,
    title: 'Multi-AI System',
    shortTitle: 'Multi-AI',
    status: 'completed',
    summary:
      'Коллективная работа нескольких ИИ под управлением XQELON AI Core: параллельное выполнение с ограничением concurrency, сравнение ответов, Verification Engine, разрешение противоречий и Result Synthesizer (строго mock_dry_run).',
    deliverables: [
      'Multi-AI Coordinator с разделением задачи на независимые/зависимые подзадачи через IntelligentModelRouter',
      'Bounded parallel execution: maxConcurrency, таймауты, отмена, ограниченные retry и восстановление',
      'Response Comparison Engine: совпадения, противоречия, пробелы и эвристическая оценка соответствия',
      'Verification Engine, Conflict Resolution и Result Synthesizer без выдумывания фактов',
      'Миграция 008 PostgreSQL (9 таблиц Multi-AI), защищённый REST API и раздел интерфейса Multi-AI System',
    ],
    modules: ['ai-core/multi-ai/', 'database/', 'backend/', 'src/'],
  },
  {
    number: 6,
    title: 'Memory System',
    shortTitle: 'Память',
    status: 'in_progress',
    summary:
      'Многоуровневая система памяти (Short-Term, Long-Term, Project Memory) с поиском по ключевым словам и актуальности (без embeddings/платных API), консолидацией, обнаружением противоречий, строгими правилами приватности и защитой от prompt injection.',
    deliverables: [
      'Short-Term, Long-Term и Project Memory с историей изменений и сроком актуальности',
      'Поиск по ключевым словам и ранжирование по релевантности/свежести без векторных сервисов',
      'Memory Consolidation: дедупликация, обнаружение противоречий и обновление устаревших записей',
      'Приватность и контроль: согласие пользователя, фильтр секретов, изоляция и защита от prompt injection',
      'Миграция 009 PostgreSQL (расширение memory_entries + 4 таблицы), REST API и Memory Manager UI',
    ],
    modules: ['ai-core/memory/', 'database/', 'backend/', 'src/'],
  },
  {
    number: 7,
    title: 'Интеграция контекста и расширенный failover',
    shortTitle: 'Контекст и failover',
    status: 'planned',
    summary:
      'Безопасная подача контекста из памяти в задачи AI Core и расширенные сценарии резервного переключения.',
    deliverables: [
      'Политика автоматического failover с контролем таймаутов',
      'Автоматический отбор релевантной памяти перед выполнением задачи (при согласии пользователя)',
      'Защита от зацикливания и каскадных отказов',
      'Аудит использованных фрагментов контекста',
    ],
    modules: ['ai-core/orchestration/', 'ai-core/memory/', 'ai-core/router/'],
  },
  {
    number: 8,
    title: 'AI Agents и инструменты',
    shortTitle: 'Агенты',
    status: 'planned',
    summary:
      'Архитектура специализированных агентов с реестром инструментов и обязательным подтверждением опасных операций.',
    deliverables: [
      'Каталог агентов и шаблоны задач с ограниченным набором инструментов',
      'Песочница выполнения и таймауты для каждого шага агента',
      'Механизм подтверждения действий пользователем (human-in-the-loop)',
      'Пошаговая история выполнения операций агента',
    ],
    modules: ['ai-core/agents/', 'security/', 'backend/'],
  },
  {
    number: 9,
    title: 'Знания и документы (RAG)',
    shortTitle: 'RAG',
    status: 'planned',
    summary:
      'Загрузка и индексация пользовательских документов, гибридный поиск и формирование ответов со ссылками на источники.',
    deliverables: [
      'Безопасная загрузка и проверка типов документов',
      'Разбиение текстов на фрагменты и построение поискового индекса',
      'Гибридный поиск по ключевым словам и смыслу',
      'Прикрепление цитат и ссылок на исходные фрагменты',
    ],
    modules: ['database/', 'ai-core/memory/', 'src/'],
  },
  {
    number: 10,
    title: 'Мультимодальность и голос',
    shortTitle: 'Голос и медиа',
    status: 'planned',
    summary:
      'Расширение рабочего пространства поддержкой изображений, вложений, голосового ввода и озвучивания ответов.',
    deliverables: [
      'Загрузка и предпросмотр изображений в чате',
      'Анализ визуальных вложений через совместимые модели',
      'Голосовой ввод запросов и транскрибация',
      'Управление озвучиванием ответов с соблюдением настроек пользователя',
    ],
    modules: ['src/', 'backend/', 'ai-core/providers/'],
  },
  {
    number: 11,
    title: 'Наблюдаемость и контроль качества',
    shortTitle: 'Мониторинг',
    status: 'planned',
    summary:
      'Системная наблюдаемость, аудит ошибок, учёт расхода токенов и автоматические проверки качества ответов.',
    deliverables: [
      'Структурированное журналирование запросов по Request ID',
      'Отслеживание задержек, доли ошибок и использования квот',
      'Лимиты потребления по пользователям и проектам',
      'Набор регрессионных сценариев для проверки провайдеров',
    ],
    modules: ['backend/', 'database/', 'tests/'],
  },
  {
    number: 12,
    title: 'Масштабирование и релиз',
    shortTitle: 'Релиз',
    status: 'planned',
    summary:
      'Подготовка к промышленной эксплуатации: контейнеризация, автоматический CI/CD, нагрузочное тестирование и документация.',
    deliverables: [
      'Воспроизводимая production-сборка и конфигурация контейнеров',
      'Автоматический конвейер сборки, проверки типов и тестов',
      'Проверка устойчивости под нагрузкой и сценариев восстановления',
      'Полное руководство администратора и регламент обновлений',
    ],
    modules: ['documentation/', 'tests/', 'security/'],
  },
];

export interface RoadmapSummaryCounts {
  total: number;
  completed: number;
  inProgress: number;
  planned: number;
}

export function getRoadmapSummary(
  stages: ReadonlyArray<RoadmapStage> = ROADMAP_STAGES,
): RoadmapSummaryCounts {
  let completed = 0;
  let inProgress = 0;
  let planned = 0;

  for (const stage of stages) {
    if (stage.status === 'completed') completed += 1;
    else if (stage.status === 'in_progress') inProgress += 1;
    else planned += 1;
  }

  return {
    total: stages.length,
    completed,
    inProgress,
    planned,
  };
}
