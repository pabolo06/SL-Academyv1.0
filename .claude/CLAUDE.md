# SL Academy — CLAUDE.md

Plataforma B2B de educação hospitalar para médicos. Multi-tenant, com isolamento via Supabase RLS.

## Stack

**Backend:** FastAPI · Python 3.11 · Supabase (PostgreSQL + RLS) · Redis · Celery · Pydantic v2  
**Frontend:** Next.js 14 (App Router) · TypeScript · Tailwind CSS · SWR · Iron Session  
**Deploy:** Railway (backend + worker + cron) · Vercel (frontend)  
**AI:** OpenAI + Groq · CDSS service · burnout analyzer

## Estrutura

```
backend/
  api/routes/     # 20 rotas (auth, tracks, lessons, tests, doubts, ai, rostering, schedule...)
  core/           # config.py, database.py, cache.py, secrets.py
  models/         # Pydantic models
  services/       # lógica de negócio
  middleware/     # auth, error_handler, monitoring
  tasks/          # Celery + APScheduler
  scripts/        # manutenção (backup, purge, rotate_secrets)

frontend/
  app/            # pages (App Router)
  components/     # componentes React
  lib/            # utilities
  types/          # TypeScript types
  e2e/            # Playwright
```

## Padrões

- **Auth:** sessão via Iron Session (cookie `oslo_session`); middleware valida em todas as rotas protegidas
- **Multi-tenant:** toda query ao Supabase deve respeitar `hospital_id` do usuário logado
- **RLS:** as políticas de Row Level Security são a última linha de defesa — nunca confiar só no backend
- **Pydantic v2:** usar `model_validate`, `model_dump` (não `parse_obj`/`dict`)
- **Erros:** centralizado em `middleware/error_handler.py`; não logar dados sensíveis
- **Celery tasks:** arquivos em `tasks/`; usar `@app.task` com retry e idempotência

## Regras de segurança

- Nunca expor `SUPABASE_SERVICE_ROLE_KEY` em rotas públicas
- Validar `hospital_id` em TODA operação que acessa dados de pacientes ou funcionários
- Rate limiting está em `core/config.py` — não bypassar
- Secrets rotacionados via `scripts/rotate_secrets.py`

## Ambiente

```bash
# Backend
cd backend && uvicorn main:app --reload

# Frontend
cd frontend && npm run dev

# Worker Celery
cd backend && celery -A core.celery_app worker

# Cron
cd backend && celery -A core.celery_app beat
```

## Erros Railway

Antes de corrigir qualquer erro de startup no Railway, ler `RAILWAY_ERRORS.md` na raiz.

## Migrações

Migrações ficam em `supabase/` — aplicar via Supabase CLI, nunca manualmente.
