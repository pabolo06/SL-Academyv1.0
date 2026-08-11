# SL Academy — AGENTS.md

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

- **Auth:** sessão via cookie criptografado `sl_academy_session`; middleware valida em todas as rotas protegidas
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

## Linting & Formatação

**Backend** (Python 3.11 · venv em `backend/.venv311`):
- Formatação: `cd backend && .venv311/Scripts/python.exe -m black --line-length 100 .`
- Lint: `cd backend && .venv311/Scripts/python.exe -m flake8 <arquivo> --max-line-length=100 --ignore=E501,W503`
- Import sort: `cd backend && .venv311/Scripts/python.exe -m isort --profile black --skip .venv --skip .venv311 .`
- Testes: `cd backend && .venv311/Scripts/python.exe -m pytest tests/ -v`
- **Não usar `ruff`** — não está instalado neste projeto.

**Frontend** (Next.js 14 · TypeScript):
- Lint + fix: `cd frontend && npx eslint --fix <arquivo>`
- Type check: `cd frontend && npx tsc --noEmit`
- Testes unitários: `cd frontend && npm run test:ci`
- E2E: `cd frontend && npm run test:e2e`

**Hooks automáticos** (configurados em `.Codex/settings.json`):
- Ao editar `.py` → `black` auto-formata + `flake8` reporta erros
- Ao editar `.ts/.tsx/.js/.jsx` → `eslint --fix` auto-corrige + reporta erros restantes

## Gerenciamento de Processos

- Antes de assumir que uma mudança de código entrou em vigor, verificar se não há processos stale (uvicorn, node) rodando código antigo.
- No Windows, verificar processos tanto no WSL quanto no Windows nativo com `Get-Process python` ou `tasklist | findstr python`.
- Após mudanças no backend, matar processos stale, reiniciar com o venv correto e bater um health endpoint antes de debugar qualquer erro reportado.

## Restrições de Ambiente

- Este projeto **não deve rodar** de dentro de um diretório sincronizado pelo OneDrive — file locking pode quebrar artefatos de build.
- Processos Windows nativos devem ser encerrados com PowerShell/tasklist, não com comandos kill do WSL.

## Arquitetura — Preferências

- Para uploads de arquivos/vídeos, preferir uploads diretos client-side; **não usar presigned URL flows**.

## Secrets & Deploy

- Nunca commitar secrets; escanear por chaves expostas antes de qualquer commit.
- Ao rotacionar chaves Supabase/API, atualizar tanto Vercel quanto Railway.
- Para mudanças de env vars no Vercel, usar a CLI com project link explícito (o MCP não consegue setar env vars diretamente).

## Debugging — Regra dos 2 Attempts

- Se a mesma abordagem falhar 2 vezes, **parar** e apresentar 2-3 alternativas arquiteturais antes de continuar iterando.
- Não continuar patchando a mesma abordagem indefinidamente.

## Erros Railway

Antes de corrigir qualquer erro de startup no Railway, ler `RAILWAY_ERRORS.md` na raiz.

## Migrações

Migrações ficam em `supabase/` — aplicar via Supabase CLI, nunca manualmente.
