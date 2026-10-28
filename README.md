# SL Academy (Oslo)

Plataforma B2B de educação hospitalar e operação médica. Combina trilhas de microlearning com a
gestão do dia a dia do hospital: escala de plantões, trocas, sobreaviso e indicadores do Pronto
Atendimento. É multi-tenant: cada hospital só enxerga os próprios dados, com isolamento garantido
pelo backend e pelas políticas RLS do Supabase.

Em produção: frontend em `sl-academy.vercel.app` (Vercel) e backend, worker e agendador no Railway.

## Funcionalidades

### Médico

- **Tela inicial**: próxima aula obrigatória, próximo plantão, minhas equipes, dúvidas pendentes e
  o card **Reciclagem pendente** (pós-teste vencido há mais de 180 dias em uma trilha).
- **Trilhas e aulas** (`/tracks`): aulas em vídeo agrupadas em módulos, pré e pós-teste, anexos em
  PDF e progresso.
- **Escala** (`/shifts`): calendário do mês com os próprios plantões e a escala da equipe, na ordem
  dos turnos configurada pelo hospital. Assinatura do calendário (Google Agenda e outros via `.ics`).
- **Troca de plantão** (`/shifts/swap`): escolha do plantão, busca do colega pelo nome, envio,
  cancelamento de pedido pendente e limpeza do histórico (Remover / Limpar).
- **Sobreaviso** (`/on-call`): quem está de sobreaviso agora, com contato direto.
- **Minha equipe** (`/my-team`) e **Dúvidas** (`/doubts`).

### Gestor

- **Cockpit gerencial** e **Intervenções educacionais**: fila de risco por equipe e ações.
- **Resultados do PA**: lançamentos mensais, histórico de versões, convênios e análise.
- **Escala operacional** (`/manager/schedule`): grade semanal e mensal, montagem em lote, cópia de
  semanas, turnos configuráveis (ex.: Manhã, Tarde, Cinderela, Noite) e exportação XLSX de
  faturamento.
- **Painel de Escala IA** (`/manager/rostering`): grade da semana com os turnos do hospital,
  pendências operacionais e assistente de IA consultivo.
- **Trocas de plantão** (`/manager/shift-swaps`): fila de aprovação e histórico. Médicos "Elite"
  têm aprovação automática, exceto quando a troca gera turno no mesmo dia ou descanso menor que
  11h: esses casos sempre vão para o gestor.
- **Escala de sobreaviso** (`/manager/on-call`): especialidades, contatos, lançamento por turno e
  **importação por planilha CSV/XLSX** (prévia validada, confirmação atômica e recuperação segura).
- **Trilhas** (com módulos e campanhas obrigatórias), **Equipe hospitalar** (usuários, convites,
  equipes e setores) e **Central de dúvidas**.

O sistema é responsivo e utilizável no celular (menu lateral próprio, agenda em lista e modais
roláveis).

## Arquitetura

```
backend/                 FastAPI (Python 3.11)
  api/routes/            Endpoints por domínio (auth, tracks, lessons, schedule, shift_swap,
                         on_call, pa_results, teams, rostering, admin, ...)
  core/                  Configuração, banco, cache e Celery (celery_app.py)
  middleware/            Sessão, tratamento de erros e monitoramento
  models/                Modelos Pydantic v2
  services/              Regras de negócio
  tasks/                 Tarefas Celery (IA, reenvio de convite, micro-learning)
  tests/                 Pytest
frontend/                Next.js 14 (App Router, TypeScript)
  app/                   Páginas
  components/            Componentes React
  lib/                   Clientes de API, hooks e utilitários
  types/                 Tipos TypeScript
  __tests__/             Jest + Testing Library
  e2e/                   Playwright (backend simulado com page.route)
  scripts/               check-build-env.mjs (guarda do build)
supabase/migrations/     Schema, RLS e funções (aplicadas via Supabase CLI)
docs/                    PRDs, SPECs e planos de sprint de cada entrega
SPEC_PROGRESS.md         Andamento das sprints e pendências (kanban do projeto)
```

## Stack

| Camada | Tecnologias |
|---|---|
| Backend | FastAPI 0.115, Pydantic v2, Supabase (PostgreSQL + RLS), Redis, Celery 5 |
| Frontend | Next.js 14.2, React 18.3, TypeScript 5, Tailwind CSS 3.4, SWR |
| IA | Groq (LLM) e OpenAI (embeddings) |
| Testes | Pytest, Jest, Playwright |
| Infra | Railway (backend e worker), Vercel (frontend, Node 24), Supabase |

## Deploy

São **dois repositórios remotos**, e uma publicação completa exige os dois pushes:

```bash
git push slv1 main     # Railway: serviços web e worker
git push origin main   # Vercel: frontend (rootDirectory = frontend)
```

Serviços no Railway:

| Serviço | Comando |
|---|---|
| `web` | `uvicorn main:app` (health check `/health`) |
| `worker` | `celery -A core.celery_app worker -B ...` (worker com agendador embutido; manter 1 réplica) |
| `Redis` | broker do Celery |

Build (Dockerfile da raiz), comando de start, health check e restart ficam nas configurações de cada serviço no Railway. Os arquivos `railway.json` / `railway.worker.json` (Config as Code) foram removidos em 2026-10-28, porque deixam de ser lidos em 2026-12-01. O `worker` precisa manter `--concurrency=2 --pool=prefork` no comando de start (evita falta de memória).

### Tarefas agendadas (Celery beat, no `worker`)

| Tarefa | Quando | O que faz |
|---|---|---|
| `invite-resend-operational-cleanup` | a cada 15 min | Recupera reservas expiradas e limpa operações encerradas de reenvio de convite |
| `micro-learning-weekly-scan` | sexta 23h (Brasília) = sábado 02:00 UTC | Cria tarefas de reciclagem por trilha e encerra as já recertificadas |

## Desenvolvimento local

Pré-requisitos: Python 3.11, Node.js 24, Redis (para o worker) e acesso a um projeto Supabase.

### Configuração

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
```

Não declare `NODE_ENV` no `frontend/.env.local`: um valor de desenvolvimento quebra o build de
produção, e o `npm run build` aborta com uma mensagem explicando isso.

### Executar

```bash
# Backend (http://localhost:8000, docs em /docs)
cd backend && .venv311/Scripts/python.exe -m uvicorn main:app --reload

# Frontend (http://localhost:3000)
cd frontend && npm install && npm run dev

# Worker com agendador (opcional)
cd backend && celery -A core.celery_app worker -B --loglevel=info
```

## Testes e qualidade

```bash
# Backend
cd backend && .venv311/Scripts/python.exe -m pytest tests/
cd backend && .venv311/Scripts/python.exe -m flake8 <arquivo> --max-line-length=100 --ignore=E501,W503

# Frontend
cd frontend && npx tsc --noEmit -p tsconfig.typecheck.json
cd frontend && npm run test:ci
cd frontend && npx playwright test --workers=1
```

- O Jest lê o `next.config.mjs`, que exige `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL` e
  `NEXT_PUBLIC_SUPABASE_ANON_KEY` no ambiente (valores fictícios bastam para os testes).
- O E2E sobe o `npm run dev` e simula todo `/api/**`. Use `--workers=1`: o dev server compila cada
  página na primeira visita e execuções em paralelo estouram o tempo limite.
- Formatação Python com Black. A largura varia entre arquivos (88 ou 100): mantenha a que o
  arquivo já usa.

## Banco de dados

- Migrations ficam em `supabase/migrations` e são aplicadas com a Supabase CLI
  (`supabase db push --linked`), nunca manualmente.
- Depois de aplicar, confira os objetos reais no banco (tabelas, funções, privilégios), e não só o
  registro em `supabase_migrations.schema_migrations`: já houve divergências entre os dois.
- Testes com banco simulado não detectam erro de SQL de migration. Valide a migration contra um
  banco real (Supabase local) antes do push.

## Segurança

- Toda operação filtra pelo `hospital_id` do usuário logado; as políticas RLS são a última linha de
  defesa.
- `get_db` usa o token do usuário (aplica RLS); `get_admin_db` usa a service role e fica restrito a
  rotas administrativas e tarefas confiáveis.
- Mutações exigem token CSRF e validação de origem; operações sensíveis usam chave de
  idempotência.
- Nunca exponha `SUPABASE_SERVICE_ROLE_KEY` em rotas públicas e nunca versione segredos. Variáveis
  só do backend ficam no Railway; na Vercel ficam apenas as `NEXT_PUBLIC_*` usadas pelo frontend.

## Documentação

- `SPEC_PROGRESS.md`: andamento das sprints, entregas e pendências.
- `docs/DocsAAAAMMDD_*`: PRD, SPEC e plano de sprints de cada entrega.
- `CLAUDE.md` e `AGENTS.md`: convenções para agentes de código.
- API: `http://localhost:8000/docs` com o backend rodando.
