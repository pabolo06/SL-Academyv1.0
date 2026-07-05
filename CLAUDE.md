# SL Academy - Contexto do Repositorio

## Stack Detectada

- Backend: FastAPI, Python 3.11, Pydantic v2, Supabase, Redis, Celery, APScheduler.
- Frontend: Next.js 14 App Router, TypeScript, React 18, Tailwind CSS, SWR, Iron Session style cookies.
- Banco: Supabase PostgreSQL com migrations em `supabase/migrations` e politicas RLS.
- Deploy: Railway para backend, worker e cron; Vercel para frontend.
- IA: OpenAI para embeddings/RAG e Groq para LLM, com servicos de CDSS e burnout.

## Estrutura Principal

- `backend/main.py`: cria a aplicacao FastAPI, configura middlewares e registra routers.
- `backend/api/routes`: endpoints por dominio, incluindo auth, tracks, lessons, tests, doubts, ai, cdss, rostering, schedule, shift_swap, upload e admin.
- `backend/core`: configuracao, database, cache, secrets e Celery.
- `backend/middleware`: autenticacao, tratamento de erros e monitoramento.
- `backend/models`: modelos Pydantic.
- `backend/services`: regras de negocio e integracoes.
- `backend/tasks`: tarefas assicronas e agendadas.
- `backend/tests`: testes backend.
- `frontend/app`: rotas Next.js App Router.
- `frontend/components`: componentes React reutilizaveis.
- `frontend/lib`: clientes de API, auth, Supabase, hooks e utilitarios.
- `frontend/types`: tipos TypeScript.
- `frontend/e2e`: testes Playwright.
- `supabase/migrations`: schema, RLS, funcoes e ajustes incrementais.

## Convencoes e Padroes Encontrados

- Autenticacao backend usa cookie criptografado `sl_academy_session` via `utils/session.py`.
- O frontend usa cookie leve `sl_session_presence` apenas para redirecionamento visual no middleware do Next.js.
- A seguranca real e aplicada no backend por `SessionValidationMiddleware` e nas politicas RLS do Supabase.
- Rotas protegidas recebem usuario atual por `get_current_user` ou cliente Supabase autenticado por `get_db`.
- `get_db` usa o token do usuario para aplicar RLS. `get_admin_db` usa service role e deve ficar restrito a rotas administrativas ou tarefas confiaveis.
- Toda feature multi-tenant deve filtrar e validar `hospital_id` do usuario logado.
- Pydantic v2 deve usar `model_validate` e `model_dump`.
- Logs nao devem expor dados sensiveis, tokens, emails completos quando evitavel, nem secrets.
- Migrações devem ser adicionadas em `supabase/migrations` e aplicadas via Supabase CLI.
- Backend usa Black com line length 100, flake8 e isort profile black.
- Frontend usa ESLint, TypeScript, Jest e Playwright.

## Comandos Relevantes

- Backend dev: `cd backend && uvicorn main:app --reload`
- Frontend dev: `cd frontend && npm run dev`
- Worker: `cd backend && celery -A core.celery_app worker`
- Cron: `cd backend && celery -A core.celery_app beat`
- Testes backend: `cd backend && .venv311/Scripts/python.exe -m pytest tests/ -v`
- Type check frontend: `cd frontend && npx tsc --noEmit`
- Testes frontend: `cd frontend && npm run test:ci`
- E2E frontend: `cd frontend && npm run test:e2e`

## Pontos de Atencao

- O projeto esta dentro de OneDrive, mas as instrucoes do repositorio indicam que processos de build podem sofrer com file locking nesse ambiente.
- Antes de debugar backend em execucao, verificar processos stale de Python ou Node no Windows.
- Antes de corrigir erro de startup Railway, ler `RAILWAY_ERRORS.md` se existir.
- Nao expor `SUPABASE_SERVICE_ROLE_KEY` em rotas publicas.
- Para uploads de arquivos ou videos, a preferencia arquitetural existente e upload direto client-side, sem fluxo de presigned URL.
