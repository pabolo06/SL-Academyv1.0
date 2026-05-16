# Architecture Map: SL Academy Platform (Oslo)
**Data:** 2026-05-14
**Run:** 20260514_214658-be3c15

## Resumo do sistema
SL Academy e uma plataforma B2B multi-tenant de educacao hospitalar que combina microlearning (video-aulas curtas, testes pre/pos) com gestao de indicadores, escalas medicas, troca de plantoes e suporte clinico por IA (CDSS/RAG). O backend e FastAPI + Supabase (PostgreSQL com RLS), o frontend e Next.js 14, e tarefas longas sao processadas via Celery + Redis. Deploy em Railway (backend/worker/cron) e Vercel (frontend).

## Vocabulario de dominio
| Termo | Significado |
|---|---|
| Hospital | Tenant raiz — isolamento multi-tenant via RLS |
| Profile | Usuario (medico ou gestor) vinculado a um hospital |
| Track | Trilha de aprendizagem (colecao de aulas) |
| Lesson | Aula individual com video, posicao na trilha, e testes |
| Question (pre/post) | Pergunta de avaliacao vinculada a aula, tipo pre-teste ou pos-teste |
| TestAttempt | Submissao de prova com score |
| Doubt | Duvida enviada por medico sobre uma aula, com workflow pending->answered |
| Indicator | Metrica hospitalar (ex: taxa de infeccao) com data de referencia |
| Schedule / ScheduleSlot | Escala medica semanal e seus turnos individuais |
| ShiftSwap | Pedido de troca de plantao com workflow multi-etapa (PENDING_PEER -> PENDING_MANAGER -> APPROVED/REJECTED) |
| CDSS | Clinical Decision Support System — RAG sobre protocolos internos |
| Watcher | Servico que monitora fontes externas (PubMed, Min. Saude) para alertas clinicos |
| Rostering | Logica de escala pura (sem IA), checagem de credenciais |
| BurnoutAnalyzer | Analise de risco de burnout baseada em carga horaria e historico de trocas |
| FHIR Integration | Envio de payloads FHIR para webhooks hospitalares apos certificacao |
| Occupational | Saude ocupacional — alertas e micro-learning tasks |
| MicroLearning | Tarefas de aprendizagem rapida atribuidas a medicos |
| Focal Point | Medico com acesso a materiais especializados de suporte |

## Modules top-level

### backend/core
- **Path:** `backend/core/`
- **Role:** Infraestrutura central — configuracao (pydantic-settings), conexao Supabase, Celery, Redis cache, secrets, monitoring (Sentry), alertas
- **Dependencias:** supabase-py, redis, celery, sentry-sdk, pydantic-settings
- **Chamadores:** Praticamente todos os outros modules do backend (config e database sao importados por routes, services, middleware)

### backend/middleware
- **Path:** `backend/middleware/`
- **Role:** Middleware HTTP — SessionValidationMiddleware (validacao de sessao via cookie Iron Session ou Bearer JWT), error handler global, monitoring middleware
- **Dependencias:** core/config, core/database, utils/session, python-jose, redis
- **Chamadores:** main.py (registra middlewares no app FastAPI)

### backend/api/routes
- **Path:** `backend/api/routes/`
- **Role:** Camada de rotas da API REST — 22 routers FastAPI cobrindo auth, tracks, lessons, questions, test_attempts, doubts, indicators, ai, upload, admin, youtube, schedule, monitoring, cdss, rostering, watcher, occupational, health, shift_swap
- **Dependencias:** models (Pydantic), services, core/database (get_db), middleware/auth (require_role), utils
- **Chamadores:** main.py (inclui todos os routers no app)

### backend/services
- **Path:** `backend/services/`
- **Role:** Logica de negocio — AI service (OpenAI/Groq), CDSS (RAG com embeddings), shift swap (validacao + auto-approval), rostering (escala pura), burnout analyzer, FHIR integration, scrapling watcher, scoring, indicators, micro-learning, idempotency, audit
- **Dependencias:** core/database, core/config, models, utils, openai, groq, scrapling, httpx
- **Chamadores:** api/routes (invocam services para logica de negocio), tasks (Celery tasks invocam services async)

### backend/models
- **Path:** `backend/models/`
- **Role:** Modelos Pydantic de request/response — auth, tracks, tests, doubts, indicators, schedule, shift_swap, ai
- **Dependencias:** pydantic
- **Chamadores:** api/routes (validacao de entrada/saida)

### backend/utils
- **Path:** `backend/utils/`
- **Role:** Utilitarios transversais — session manager (Iron Session), rate limiter, audit logger, file validation, PII scrubber, database retry, purge_deleted, validation helpers
- **Dependencias:** core/config, redis, cryptography
- **Chamadores:** middleware, api/routes, services

### backend/tasks
- **Path:** `backend/tasks/`
- **Role:** Tarefas Celery assincronas — ai_tasks (embeddings, bulk AI, CDSS, rostering chat), watcher_tasks (varredura semanal de guidelines clinicos)
- **Dependencias:** core/celery_app, services (ai_service, cdss_service, rostering_service, scrapling_watcher)
- **Chamadores:** Celery worker (Railway worker service), Celery Beat (agendamento semanal)

### backend/scripts
- **Path:** `backend/scripts/`
- **Role:** Scripts de manutencao — backup/restore DB, rotacao de secrets, warm cache, purge de soft-deleted records, occupational cron, SQL fixtures
- **Dependencias:** core/database, core/config, supabase
- **Chamadores:** Railway cron service (occupational_cron.py), operadores manuais

### frontend/app
- **Path:** `frontend/app/`
- **Role:** Paginas Next.js 14 (App Router) — landing page, login (medico/gestor), dashboard (medico), tracks/lessons, doubts, shifts, cdss, privacy, terms, e area de gestor (manager/) com sub-paginas: dashboard, doubts (Kanban), schedule, rostering, shift-swaps, occupational, watcher, users, tracks
- **Dependencias:** components, lib/api, lib/contexts/AuthContext, types, hooks
- **Chamadores:** Navegacao do usuario via browser

### frontend/app/api/[...proxy]
- **Path:** `frontend/app/api/[...proxy]/route.ts`
- **Role:** API proxy — Route Handler que encaminha todas as requisicoes /api/* do frontend para o backend FastAPI, garantindo forwarding correto de cookies (Set-Cookie / Cookie)
- **Dependencias:** Next.js server runtime, NEXT_PUBLIC_BACKEND_INTERNAL_URL
- **Chamadores:** Todas as chamadas API do frontend passam por aqui em producao (Vercel -> Railway)

### frontend/components
- **Path:** `frontend/components/`
- **Role:** Componentes React reutilizaveis — KanbanBoard (gestao de duvidas), Header, Sidebar, DashboardLayout, VideoPlayer, TestForm, ImageUpload, SpreadsheetUpload, ErrorBoundary, Toast, ProtectedRoute, rostering/* (MyScheduleTable, PendingSwapsTable, SwapRequestForm, SwapHistoryTable), Users/* (UsersTable, UserCard), AIAssistant, DossieCard, SystemHealthBanner
- **Dependencias:** lib/api, types, Radix UI, framer-motion, recharts, react-hook-form, react-dropzone, @hello-pangea/dnd
- **Chamadores:** frontend/app (paginas)

### frontend/lib
- **Path:** `frontend/lib/`
- **Role:** Camada de infraestrutura do cliente — API client (fetchApi com auth headers), api modules especificos (ai, doubt, hospital, indicators, schedule, shift_swap, tracks, upload), AuthContext, hooks (useData/SWR, usePWA, useDashboardRealtime, useShiftSwapRealtime, useAuth, useTheme), config, supabase client, offlineDb (IndexedDB), cache, file upload
- **Dependencias:** supabase-js, swr, idb, iron-session
- **Chamadores:** components, app pages

### frontend/types
- **Path:** `frontend/types/`
- **Role:** Definicoes TypeScript compartilhadas — UserProfile, Track, Lesson, Question, TestAttempt, Doubt, Indicator, Schedule, ShiftSwap, CDSS, Watcher, Occupational, e tipos de API
- **Dependencias:** nenhuma
- **Chamadores:** Todos os modules do frontend

### supabase/migrations
- **Path:** `supabase/migrations/`
- **Role:** 26 migracoes SQL que definem o schema completo — tabelas core (hospitals, profiles, tracks, lessons, questions, test_attempts, doubts, indicators), RLS policies, triggers, audit_logs, performance indexes, schedules, hospital_features, cdss_functions (pgvector), shift_swaps, clinical_alerts, hospital_integrations, occupational_health, storage RLS
- **Dependencias:** PostgreSQL, pgvector (embeddings), Supabase auth.users
- **Chamadores:** Supabase CLI (aplicacao de migracoes)

## Fluxos principais

### Fluxo de Autenticacao
1. Medico/Gestor acessa /login ou /login-gestor no frontend
2. Frontend envia credenciais via POST /api/auth/login/medico (ou /gestor) — passa pelo proxy [...proxy]
3. Backend valida credenciais via Supabase Auth, cria sessao Iron Session, seta cookie httpOnly
4. Frontend recebe resposta, seta cookie de presenca (sl_session_presence) para o middleware Next.js
5. Requisicoes subsequentes: middleware Next.js verifica presenca -> proxy encaminha com cookie -> SessionValidationMiddleware valida sessao ou Bearer JWT -> request.state.session injetado

### Fluxo de Microlearning (Medico)
1. Medico acessa /tracks -> lista trilhas do hospital via GET /api/tracks
2. Seleciona trilha -> lista aulas via GET /api/tracks/:id/lessons
3. Faz pre-teste -> POST /api/test-attempts com type=pre
4. Assiste video (VideoPlayer com tracking de progresso)
5. Faz pos-teste -> POST /api/test-attempts com type=post
6. Score calculado pelo scoring service, resultado retornado
7. Se aprovado, FHIR integration envia payload de certificacao para webhook do hospital

### Fluxo de Troca de Plantao (Shift Swap)
1. Medico acessa /shifts, ve sua escala via GET /api/schedule
2. Solicita troca -> POST /api/shift-swap com target_id e slot_id
3. shift_swap_service valida regras (11h descanso, max semanal, credenciais) -> warnings/errors
4. Se valido, swap criado com status PENDING_PEER
5. Medico-alvo aceita -> status muda para PENDING_MANAGER
6. Elite auto-approval: se score >= threshold e sem warnings criticos, aprovacao automatica (APPROVED_AUTO)
7. Ou gestor aprova/rejeita manualmente -> APPROVED_MANUAL / REJECTED
8. Realtime updates via useShiftSwapRealtime (Supabase Realtime)

### Fluxo CDSS (Clinical Decision Support)
1. Medico acessa /cdss, digita pergunta clinica
2. Frontend envia via POST /api/cdss/query
3. cdss_service gera embedding da pergunta via OpenAI text-embedding-3-small
4. pgvector cosine similarity busca aulas/POPs mais relevantes
5. Contexto + pergunta enviados ao LLM (Groq) para gerar resposta com citacoes
6. Resposta retornada com citations (lesson_id, titulo, similaridade) e nivel de confianca

### Fluxo de Gestao de Duvidas (Gestor)
1. Medico envia duvida via /doubts -> POST /api/doubts
2. Gestor acessa /manager/doubts -> KanbanBoard (pending / answered)
3. Gestor responde duvida -> PATCH /api/doubts/:id com answer
4. Opcionalmente, ai_service gera resumo automatico (ai_summary)

## Hotspots de complexidade

- **shift_swap (routes + service):** O maior modulo em linhas (897 linhas na rota, 433 no service, 33.755 bytes no arquivo de rota). Contem workflow multi-etapa com 6 estados, validacao de regras trabalhistas (11h descanso, max semanal), auto-approval scoring, e integracao com schedules. O arquivo de testes tem quase 2000 linhas (test_shift_swap_routes.py = 79KB). A interface e ampla e as regras de negocio sao intrincadas — module profundo mas com interface extensa. Merece triagem para avaliar se ha oportunidade de separar validacao, state machine e persistence.

- **middleware/auth.py (SessionValidationMiddleware + Bearer validation):** 365 linhas com logica complexa de fallback em cadeia: cookie Iron Session -> Bearer JWT local (python-jose com 3 tentativas de decode) -> Bearer JWT remoto (Supabase REST) -> Redis profile cache -> DB profile lookup. Executa sincronamente dentro de run_in_executor com timeout de 10s. Mistura preocupacoes de auth, caching e profile resolution num unico metodo. Alto risco de bugs sutis.

- **KanbanBoard.tsx:** 1019 linhas num unico componente React. Implementa drag-and-drop de duvidas entre colunas, filtros, respostas inline, e UI complexa. Concentra logica de estado, fetch, e renderizacao — candidato a decomposicao.

- **CDSS + AI pipeline (cdss_service + ai_tasks + embeddings):** Cadeia longa: OpenAI embeddings -> pgvector -> Groq LLM -> cache TTL. Graceful degradation implementada (fallbacks quando keys nao configuradas), mas a cadeia de dependencias externas (OpenAI, Groq, pgvector) cria fragilidade em producao. Merece triagem para avaliar resiliencia e observabilidade.

## O que nao foi mapeado
- Conteudo detalhado de todas as 26 migracoes SQL (apenas 001_init_schema e os nomes foram verificados)
- Logica interna completa de cada rota da API (apenas headers/docstrings lidos para a maioria)
- Testes do frontend (__tests/, e2e/) — estrutura listada mas nao inspecionada em detalhe
- Configuracao completa de CI/CD (GitHub Actions) — nao encontrado arquivo .github/workflows no escopo (pode estar fora do diretorio ou ignorado pelo git)
- Conteudo dos arquivos .env (credenciais — corretamente nao inspecionados)
- types/supabase.ts (30KB, gerado automaticamente pelo Supabase) — nao lido em detalhe
- frontend/lib/api_legacy.ts — existe um arquivo legado de 13KB que pode conter duplicacao com o novo lib/api/
- Detalhes da configuracao PWA (manifest.json, service worker, offlineDb) — listados mas nao aprofundados
- Playwright e2e tests — estrutura existe mas conteudo nao inspecionado
- Logica interna do register_migrations.py na raiz do projeto — nao lido
