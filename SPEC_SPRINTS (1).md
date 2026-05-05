# Spec de Execução por Sprints — Oslo / SL Academy

**Par com:** `AUDITORIA_CODIGO.md`, `SOLUCOES.md`, `FIX_TENANT_LOGIN.md`
**Uso:** cada tarefa abaixo foi escrita pra ser jogada num IDE agent (Cursor, Claude Code, Continue) isoladamente. Copia o bloco da tarefa inteira, cola no chat do agente, e ele tem tudo: contexto, arquivos, mudança, validação.

**Convenções:**
- Cada tarefa tem ID (`S0.1`, `S1.2`, …), **Contexto**, **Arquivos**, **Mudança**, **Validação**, **Depende de**.
- Cada tarefa é um PR.
- Nada aqui fala de rotação de chave vazada — isso fica fora do escopo dessas sprints.

**Ordem crítica:** Sprint 0 tem vulnerabilidades que valem incidente de segurança — **não pular**. Depois a ordem pode ser flexibilizada.

---

## Sprint 0 — CRÍTICO (1–2 dias)

> Objetivo: fechar buracos que permitem escalada de privilégio, exposição de infra e container inseguro.

### S0.1 — Fix de isolamento de tenant (login médico × gestor)

**Contexto:**
O portal de gestor (`/login?role=manager`) e o portal médico (`/login?role=doctor`) **não têm isolamento real**. Hoje, um gestor consegue logar pelo portal médico e vê menus de médico; e qualquer pessoa que abra `/login?role=manager` e se cadastrar vira manager no banco. Três defeitos se somam:

1. `frontend/app/login/page.tsx:148-153` chama `supabase.auth.signInWithPassword` direto — os endpoints `/auth/login/medico` e `/auth/login/gestor` do backend (que têm validação `profile.role == expected_role` em `backend/api/routes/auth.py:87-91`) existem mas **nunca são chamados**.
2. `supabase/migrations/003_triggers.sql:26` → `COALESCE((NEW.raw_user_meta_data->>'role')::user_role, 'doctor')`. Combinado com `frontend/app/login/page.tsx:197` (`options: { data: { full_name, role } }`, com `role` vindo da URL), permite escalada: qualquer signup em `/login?role=manager` vira `manager` no banco.
3. `frontend/lib/contexts/AuthContext.tsx:27` → `role: profile?.role || 'doctor'`. Se o fetch do profile retorna `null` silencioso (RLS quirk, race, perfil ausente), o usuário vira "doctor" sem erro.

**Arquivos:**
- `supabase/migrations/020_fix_profile_trigger.sql` (criar)
- `supabase/migrations/021_lock_role_column.sql` (criar)
- `frontend/app/login/page.tsx` (editar `handleLogin` e `handleRegister`)
- `frontend/lib/contexts/AuthContext.tsx` (editar `buildProfile` e o listener)
- `backend/api/routes/auth.py` (remover endpoint `/login` genérico depois de validar)

**Mudança:** aplicar os 6 passos detalhados em `FIX_TENANT_LOGIN.md`. Resumo:
1. **Trigger 020:** aceitar `raw_user_meta_data.role` só quando `NEW.invited_at IS NOT NULL` (convite admin). Caso contrário, força `'doctor'`.
2. **RLS 021:** policy `profiles_update_self` com `WITH CHECK` que bloqueia o próprio usuário de mudar `role`/`hospital_id`; `profiles_update_by_manager` só pro mesmo hospital.
3. **Frontend login:** passar a chamar `POST /auth/login/{medico|gestor}` antes de acionar Supabase client-side. 403 do backend → mensagem específica ao usuário.
4. **Frontend register:** remover `role` do `options.data` do `signUp`. Bloquear register quando `isManager` com mensagem "Cadastro de gestor é apenas por convite".
5. **AuthContext:** `buildProfile` retorna `null` quando falta `role` ou `hospital_id`. Listener chama `supabase.auth.signOut()` e seta erro se veio null.
6. **Backend:** remover `@router.post("/login")` legado em `backend/api/routes/auth.py:213-263` depois do frontend migrar.

**Validação:**
- Criar gestor via admin invite; `POST /auth/login/medico` com essa credencial → **403**.
- `POST /auth/login/gestor` com credencial de médico → **403**.
- Signup público em `/login?role=manager` → `SELECT role FROM profiles WHERE id='<user-id>'` = `'doctor'`.
- Forçar timeout no fetch de profile → UI não mostra menus de doctor, mostra mensagem de erro e desloga.
- Médico logado tentando `/manager/dashboard` → redirect (precisa S1.3 pronto pra esse teste passar server-side; enquanto isso, confiar no client-side).

**Depende de:** nenhum (mas S1.3 complementa).

---

### S0.2 — Dockerfile com HEALTHCHECK + usuário não-root

**Contexto:**
`Dockerfile` e `backend/Dockerfile` rodam como root e não têm `HEALTHCHECK`. Container comprometido tem acesso total ao FS da imagem; orquestrador não detecta processo travado (só crash). Railway faz healthcheck via HTTP externo, mas a camada Docker fica cega — se o processo travar sem crashar, Railway eventualmente mata, mas Docker Compose/K8s/qualquer outra orquestração local não.

**Arquivos:**
- `backend/Dockerfile`
- `Dockerfile` (raiz — se for outro serviço, aplicar o mesmo padrão)

**Mudança:** no `backend/Dockerfile`, acrescentar (antes de `CMD`):

```dockerfile
RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*
RUN groupadd --system app && useradd --system --gid app --home /app app
# ... depois de COPY, antes de USER:
RUN chown -R app:app /app
USER app

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -fsS "http://localhost:${PORT:-8000}/health" || exit 1
```

Versão completa em `SOLUCOES.md#1.2`.

**Validação:**
```bash
docker build -t oslo-backend backend/
docker run --rm -d -p 8000:8000 --name t oslo-backend
sleep 25
docker inspect --format='{{.State.Health.Status}}' t   # healthy
docker exec t whoami                                     # app
docker rm -f t
```

**Depende de:** nenhum.

---

### S0.3 — Setar `SESSION_SECRET_KEY` ≥32 chars em todos os ambientes

**Contexto:**
`backend/.env.development:24` e `backend/.env.staging:25` têm placeholders mais curtos que 32 chars. O validator em `backend/core/config.py:67-74` **vai quebrar a inicialização** desses ambientes quando alguém rodar fora do Railway (que tem sua própria env). Impacto: dev/staging param de subir, e pior — alguém pode remover o validator pra "destravar" e acabar rodando com chave fraca.

**Arquivos:**
- Painel Railway (ambientes `production`, `staging`, `development` se existir)
- `backend/.env.local` (cada dev local, fora do Git)

**Mudança:** gerar por ambiente:
```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```
E colar em cada painel **separadamente** (valores diferentes por ambiente). Pra dev local: criar `backend/.env.local` (já ignorado via `.gitignore:7-24`) com o valor.

**Validação:**
- `curl https://<api>/health` → 200 em prod e staging.
- Logs do Railway: zero `ValidationError` vindo de `core/config.py`.
- Em dev: `uvicorn backend.main:app` sobe sem erro.

**Depende de:** nenhum.

---

## Sprint 1 — ALTO (1 semana)

> Objetivo: eliminar exposição de infraestrutura, fortalecer proteção de rota e migrar token pra cookie httpOnly.

### S1.1 — `next.config.mjs` derivando host das env vars

**Contexto:**
`frontend/next.config.mjs:1-2,54,61` tem o host do Supabase (`joewhfllvdaygffsosor.supabase.co`) e a URL do Railway hardcoded no código. Isso (a) expõe infra pra qualquer um que clone o repo, (b) prende build a um ambiente específico — não dá pra ter staging com imagem igual, e (c) qualquer troca de projeto Supabase exige edição de código + deploy, não só env var.

**Arquivos:**
- `frontend/next.config.mjs`
- Painel Vercel → Environment Variables

**Mudança:** trocar as constantes hardcoded por derivação de `process.env.NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_API_URL`, com `throw` no startup se faltar. Usar `new URL(SUPABASE_URL).host` pra montar CSP e `remotePatterns`. Trocar `images.domains` por `images.remotePatterns`. Código completo em `SOLUCOES.md#1.1`.

Definir na Vercel:
```
NEXT_PUBLIC_SUPABASE_URL=https://<projeto>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon>
NEXT_PUBLIC_API_URL=https://<railway-host>
```

**Validação:**
- `NEXT_PUBLIC_SUPABASE_URL= npm run build` falha com erro claro.
- `curl -I https://app.slacademy.com | grep -i content-security-policy` contém o host da env.
- Buscar no código: `grep -rn "joewhfllvdaygffsosor\|web-production-e40b7" frontend/` → zero ocorrências.

**Depende de:** nenhum.

---

### S1.2 — Remover `role` da URL do login

**Contexto:**
`frontend/app/login/page.tsx:87` lê `role` de `searchParams`. Isso é usado só pro UI (copy/cor) mas induz erro: usuário pode bookmark `/login?role=manager` pra tentar signup de gestor. Depois do S0.1 o backend já rejeita isso, mas a URL fica como "porta aberta" pro usuário tentar e ver erro — melhor sair.

**Arquivos:**
- `frontend/app/login/page.tsx`

**Mudança:**
- Trocar `const role = searchParams.get('role') || 'doctor'` por estado local com seletor explícito (tabs ou segmented control).
- No submit, endpoint de domínio é escolhido pelo estado local, não pela URL.
- Remover os `router.push('/login?role=...')` de `:445`.

**Validação:**
- `/login?role=manager` não muda mais nada na UI.
- `grep -n "searchParams.get..role" frontend/app/login/page.tsx` → zero.

**Depende de:** S0.1 (os dois mexem no login page — fazer S0.1 primeiro e S1.2 consolida).

---

### S1.3 — `frontend/middleware.ts` — proteção server-side

**Contexto:**
Hoje `components/ProtectedRoute.tsx:25,31` decide proteção no cliente. A página chega a renderizar ~100ms antes do redirect — conteúdo protegido vaza pra quem abre DevTools. E com o S0.1, ainda falta a guarda **por role** no server pra impedir médico abrir `/manager/*` e gestor abrir `/dashboard`.

**Arquivos:**
- `frontend/middleware.ts` (criar)
- `frontend/package.json` (instalar `@supabase/ssr`)

**Mudança:** criar `middleware.ts` com `createServerClient` do `@supabase/ssr`, que:
- Lê cookies da request.
- Chama `supabase.auth.getUser()`.
- Se user=null e rota é protegida → redirect pra `/login?next=<path>`.
- Busca `profile.role` e aplica regras:
  - `DOCTOR_ONLY = ['/dashboard','/tests','/doubts','/schedule']` — role≠doctor → redirect pra `/manager/dashboard`.
  - `MANAGER_ONLY = ['/manager','/admin']` — role≠manager → redirect pra `/dashboard`.

Código completo em `SOLUCOES.md#2.3` e bloco adicional em `FIX_TENANT_LOGIN.md#6`.

```bash
cd frontend && npm i @supabase/ssr
```

**Validação:**
- `curl -I http://localhost:3000/dashboard` sem cookie → 307 pra `/login`.
- Logar como médico, abrir `/manager/dashboard` → 307 pra `/dashboard` (aba Network).
- Logar como gestor, abrir `/dashboard` → 307 pra `/manager/dashboard`.

**Depende de:** S1.1 (NEXT_PUBLIC_SUPABASE_URL já como env).

---

### S1.4 — Migrar token Supabase pra cookie httpOnly

**Contexto:**
`frontend/lib/supabase.ts:6-12` usa o SDK browser do Supabase, que guarda token em `localStorage`. Qualquer XSS futuro vaza o token. O backend já usa cookie httpOnly pra sessão custom (`backend/utils/session.py:62-69`), mas o Supabase em paralelo segue em localStorage.

**Arquivos:**
- `frontend/lib/supabase.ts`
- `frontend/lib/supabase-server.ts` (criar)
- `frontend/lib/auth.ts` (remover `localStorage.clear()` em `:59`)
- Todos os imports `from '@/lib/supabase'` (verificar se seguem funcionando)

**Mudança:** trocar `createClient` por `createBrowserClient` do `@supabase/ssr`. Criar util `getServerSupabase()` com `createServerClient` pra uso em RSC/actions/middleware. Código em `SOLUCOES.md#2.4+2.5`.

**Validação:**
- DevTools → Application → Cookies: chave `sb-<ref>-auth-token` com `HttpOnly`, `Secure`, `SameSite=Lax`.
- `localStorage.getItem('sb-<ref>-auth-token')` → `null`.
- Login/logout/refresh de página continuam funcionando.

**Depende de:** S1.3 (os dois instalam `@supabase/ssr`; fazer juntos ou S1.3 primeiro).

---

### S1.5 — Encurtar `SESSION_MAX_AGE` pra 4h

**Contexto:**
`backend/utils/session.py:21` tem `SESSION_MAX_AGE = 86400` (24h). Combinado com S1.4 (pré-fix), se um token vazasse, atacante tinha 24h. Reduzir pra 4h diminui janela de abuso.

**Arquivos:**
- `backend/utils/session.py`
- Painel Railway → env `SESSION_MAX_AGE=14400`

**Mudança:**
```python
SESSION_MAX_AGE = 60 * 60 * 4  # 4h
```

**Validação:**
- Logar, esperar ~4h → próximo request autenticado retorna 401.
- Usuário ativo (chama `/auth/me` periodicamente): sessão renova via `session_manager.refresh_session`.

**Depende de:** nenhum.

---

### S1.6 — Renomear `.env.*` pra `.env.*.example`

**Contexto:**
`backend/.env.production`, `.env.development`, `.env.staging` e equivalentes em `frontend/` existem em disco. `.gitignore:12-24` ignora mas a presença induz commit acidental via `git add -f` e atrito mental. Melhor deixar só o `.example` como template e o valor real em `.env.local` (já ignorado).

**Arquivos:**
- Renomear 6 arquivos (backend + frontend, 3 ambientes).
- `.gitignore` (limpar entradas obsoletas).
- `backend/core/config.py` (ajustar `env_file` pra só `.env.local`).
- `backend/README.md`, `LOCALHOST.md` (atualizar instruções).

**Mudança:** comandos em `SOLUCOES.md#2.6`.

**Validação:**
- `git status` não mostra `.env.development` etc.
- `uvicorn backend.main:app` em dev sobe lendo `.env.local`.
- `npm run dev` em `frontend/` lê `frontend/.env.local`.

**Depende de:** nenhum.

---

## Sprint 2 — Dedup e Refactor (1–2 semanas)

> Objetivo: reduzir risco de drift e simplificar manutenção. Sem mudança de comportamento.

### S2.1 — Factory de rate limit no backend

**Contexto:**
`backend/utils/rate_limiter.py:84-242` tem 7 funções quase idênticas (login, test, doubts, indicators, AI, CDSS, chat). Varia só `max_requests`, `window_seconds`, `prefix`. Qualquer mudança (ex: adicionar headers `Retry-After`) precisa ser feita 7x. Também tem `getattr(request.state, "session", None) or session_manager.get_session(request)` repetido 6x entre rate_limiter e `middleware/auth.py:314`.

**Arquivos:**
- `backend/utils/rate_limiter.py` (refazer)
- `backend/utils/session.py` (adicionar `get_session_safe`)
- Todos os routers que usam `check_*_rate_limit` (substituir pelas deps novas)

**Mudança:** factory `rate_limit(max_requests, window_seconds, prefix, message)` devolvendo `Depends`. Código em `SOLUCOES.md#3.4`. `session.py` ganha `def get_session_safe(request) -> dict | None`.

**Validação:**
- `pytest backend/tests` sem regressão.
- Teste manual: fazer 6 login falhos em <15min → 7º retorna 429.

**Depende de:** nenhum.

---

### S2.2 — Simplificar fallback do JWT

**Contexto:**
`backend/middleware/auth.py:150-184` tenta raw string → base64 → até 10 iterações por token. Complexidade cara por request e logs sujos. O formato do secret é constante por projeto Supabase — dá pra detectar uma vez no startup.

**Arquivos:**
- `backend/core/secrets.py` (adicionar `_probe_jwt_secret`)
- `backend/middleware/auth.py` (simplificar `validate_token`)

**Mudança:** `_probe_jwt_secret` em `SOLUCOES.md#3.2`. Middleware passa a decodar com o formato já resolvido; fallback remoto só pra `ExpiredSignatureError`.

**Validação:**
- `pytest backend/tests -k auth` passa.
- Deploy staging: logs mostram 0 tentativas de fallback em request válida.

**Depende de:** nenhum.

---

### S2.3 — Util compartilhada de polling Celery

**Contexto:**
`backend/api/routes/ai.py:213-256` e `backend/api/routes/cdss.py:187-226` têm 40 linhas praticamente idênticas — mesmo padrão de `AsyncResult`, mesmo shape de resposta. Qualquer mudança no formato (ex: adicionar `progress`) precisa ser feita nos dois.

**Arquivos:**
- `backend/utils/celery_status.py` (criar)
- `backend/api/routes/ai.py` e `cdss.py` (substituir bloco)

**Mudança:** `poll_task(task_id, owner_user_id)` em `SOLUCOES.md#3.4`. Incluir checagem de ownership pra não vazar resultado de task de outro usuário.

**Validação:**
- `pytest backend/tests -k celery` passa.
- Tentar consultar task de outro usuário → 403.

**Depende de:** nenhum.

---

### S2.4 — Wrapper do service_role no backend

**Contexto:**
`backend/api/routes/admin.py:152-170` usa `SUPABASE_SERVICE_KEY` direto pra convidar usuários. Funciona, mas qualquer dev novo pode reusar o cliente em contexto errado (fora de rota `require_role('manager')`) e bypassar RLS sem perceber. Precisa de um ponto único com docstring explícita de risco.

**Arquivos:**
- `backend/services/admin_supabase.py` (criar)
- `backend/api/routes/admin.py` (importar dali)

**Mudança:** módulo `admin_supabase.py` em `SOLUCOES.md#3.8` com docstring em caps no topo.

**Validação:**
- `grep -rn "SUPABASE_SERVICE_KEY" backend/ --include='*.py'` → só `core/config.py` (leitura) e `services/admin_supabase.py` (uso).
- Rotas admin continuam funcionando (teste manual de invite).

**Depende de:** nenhum.

---

### S2.5 — `uploadApi` com timeout + erro tipado

**Contexto:**
`frontend/lib/api.ts:174-212` — fetch cru, sem timeout, sem `try/catch`. Upload travado em rede ruim pendura UI indefinidamente; erro 5xx some silencioso.

**Arquivos:**
- `frontend/lib/fetch.ts` (criar com `apiFetch<T>` + classe `ApiError`)
- `frontend/lib/api.ts` (refatorar `uploadApi` e gradualmente outras chamadas)

**Mudança:** `apiFetch` com `AbortController` (timeout 15s default, 30s pra upload). `ApiError` com `status`, `message`, `body`. Componentes consumidores tratam `ApiError` com toast. Código em `SOLUCOES.md#3.3`.

**Validação:**
- Simular backend down (Dev Tools → throttle → Offline) durante upload → toast após 30s, sem UI travada.
- Upload normal segue funcionando.

**Depende de:** nenhum.

---

### S2.6 — Split `app/login/page.tsx` (474 linhas)

**Contexto:**
`frontend/app/login/page.tsx` tem 474 linhas: form login, form register, role selector, race-condition refs (`loginSuccessRef`, `authLoadingStartedRef`), UI, useEffect de redirect. É ilegível; qualquer bug aqui é doloroso de investigar (ex: S0.1 fez tocar em 4 pontos espalhados).

**Arquivos:**
- `frontend/app/login/page.tsx` (slim, orquestra tabs)
- `frontend/app/login/LoginForm.tsx` (criar)
- `frontend/app/login/RegisterForm.tsx` (criar)
- `frontend/app/login/RoleSelector.tsx` (criar)
- `frontend/app/login/useAuthFlow.ts` (criar — extrai signIn/signUp + redirect)

**Mudança:** quebrar por responsabilidade. `page.tsx` fica ≤80 linhas. Hook `useAuthFlow` retorna `{ login, register, loading, error }`.

**Validação:**
- `wc -l frontend/app/login/*.tsx` — nenhum ≥200.
- Fluxo de login/register continua idêntico; `pytest`/Playwright se houver.
- `npm run lint` limpo.

**Depende de:** S0.1, S1.2 (fazer depois das mudanças de comportamento pra não retrabalhar).

---

### S2.7 — Split `lib/api.ts` (315 linhas)

**Contexto:**
Um arquivo com `scheduleApi`, `doubtApi`, `hospitalApi`, `uploadApi`, `aiApi`, etc. Navegar é ruim e dependências cruzadas ficam invisíveis.

**Arquivos:**
- `frontend/lib/api/client.ts` (criar — API_URL, getAuthHeaders, apiFetch)
- `frontend/lib/api/schedule.ts`, `doubt.ts`, `hospital.ts`, `upload.ts`, `ai.ts` (criar)
- `frontend/lib/api/index.ts` (re-exporta tudo com nomes atuais)
- `frontend/lib/api.ts` (remover — imports continuam via `@/lib/api` via index)

**Mudança:** estrutura em `SOLUCOES.md#3.6`.

**Validação:**
- `grep -rn "from '@/lib/api'" frontend/` — todos resolvem via `index.ts`.
- `npm run build` limpo.

**Depende de:** S2.5 (o `apiFetch` tem que estar pronto).

---

### S2.8 — AuthContext com retry + toast

**Contexto:**
`frontend/lib/contexts/AuthContext.tsx:51-53` faz fetch com timeout de 15s e, se timeout, usuário fica logado sem perfil e sem aviso. `:122` tem `refresh: () => {}` — função vazia. Depois de S0.1 já retornamos null em erro, mas falta UX: retry e mensagem.

**Arquivos:**
- `frontend/lib/contexts/AuthContext.tsx`

**Mudança:** `fetchProfileWithRetry(userId, 3)` com backoff exponencial (500ms, 1s, 2s); `refresh()` re-chama `fetchProfileWithRetry`; toast (via `sonner` ou equivalente) em caso final de erro. Código em `SOLUCOES.md#3.9`.

**Validação:**
- Simular erro 500 nas primeiras 2 requests da tabela `profiles` (MSW ou Supabase Studio com RLS temp quebrada) → terceira passa, sem toast.
- Simular erro persistente → toast aparece, usuário deslogado (comportamento já instalado pelo S0.1).

**Depende de:** S0.1.

---

## Sprint 3 — Polish e governance (1 semana)

> Objetivo: fechar dívida de tipo, padronizar idioma, reativar telemetria.

### S3.1 — Gerar tipos do Supabase + ligar `no-explicit-any`

**Contexto:**
`frontend/lib/api.ts:12,49,157,258`, `lib/auth.ts:39`, `components/DoubtForm.tsx:71` usam `any`. ESLint está desligado no build da Vercel (`next.config.mjs:34`) — ninguém reclama. Com tipo gerado do schema Supabase, payload fica tipado fim-a-fim.

**Arquivos:**
- `frontend/types/supabase.ts` (gerar)
- `frontend/lib/supabase.ts` e `supabase-server.ts` (usar `createBrowserClient<Database>`)
- `frontend/.eslintrc.json`
- `frontend/next.config.mjs` (`ignoreDuringBuilds: false`)
- Remover `any` nos pontos listados acima

**Mudança:**
```bash
cd frontend
npx supabase gen types typescript --project-id <ref> > types/supabase.ts
```
Em `.eslintrc.json`:
```json
{"rules": {"@typescript-eslint/no-explicit-any": "error"}}
```
Substituir cada `any` por `unknown` (+ narrowing) ou tipo do schema.

**Validação:**
- `npm run lint` em `frontend/` → zero `@typescript-eslint/no-explicit-any`.
- `npm run build` na Vercel com `ignoreDuringBuilds: false` → passa.

**Depende de:** S1.1 (SUPABASE_URL via env), S2.7 (mais fácil tipar API modularizada).

---

### S3.2 — Healthcheck no cron/worker do Railway

**Contexto:**
`railway.cron.json` e `railway.worker.json` não têm `healthcheckPath`. Worker com broker indisponível entra em loop de restart sem detecção externa.

**Arquivos:**
- `railway.worker.json`
- `railway.cron.json`
- `backend/api/routes/health.py` (adicionar `/healthz/worker`)

**Mudança:**
- Adicionar `healthcheckPath: "/healthz/worker"` + `healthcheckTimeout: 15` no worker.json.
- Rota `/healthz/worker` inspeciona `celery_app.control.inspect(timeout=2).active()`. Código em `SOLUCOES.md#3.1`.
- Cron: trocar `restartPolicyType` pra `"NEVER"` (é one-shot).

**Validação:**
- Parar Redis em staging → `/healthz/worker` retorna 503.
- Rolling update do worker → Railway detecta unhealthy e reverte.

**Depende de:** nenhum.

---

### S3.3 — Diff de migração Supabase comentado no PR

**Contexto:**
`.github/workflows/ci.yml:191-192` roda `supabase db push --dry-run` mas o output some no log do CI. Reviewer não vê o SQL real que vai rodar.

**Arquivos:**
- `.github/workflows/ci.yml`

**Mudança:** capturar output, postar como sticky comment no PR, e falhar build se houver `ALTER` sem label `migration-reviewed`. Workflow completo em `SOLUCOES.md#3.10`.

**Validação:**
- Abrir PR alterando migração → bot comenta o diff.
- Adicionar label `migration-reviewed` → CI passa.
- PR com `ALTER TABLE` sem label → CI falha com mensagem clara.

**Depende de:** nenhum.

---

### S3.4 — Padronizar idioma (inglês em código, português em user-facing)

**Contexto:**
Comentários/logs misturam português e inglês: `backend/core/config.py:46`, `core/cache.py:47,51`, `utils/rate_limiter.py:239` (erro chat em PT, resto em EN). `frontend/lib/supabase.ts:14-17`, `frontend/lib/offlineDb.ts` também.

**Regra:** código, docstrings, logs, nomes → **inglês**. Toast/erro mostrado ao usuário → **português**.

**Arquivos:** qualquer `*.py`/`*.ts`/`*.tsx` com comentário/log em PT.

**Mudança:** fazer **1 PR isolado** só com rename de idioma — não misturar com mudança funcional. Comandos de grep em `SOLUCOES.md#4.1`.

**Validação:**
- PR de review sem mudanças comportamentais (só rename).
- `pytest`/`npm test` sem regressão.

**Depende de:** nenhum. **Fazer por último** pra não ser cherry-pick doloroso em hotfix.

---

### S3.5 — Atualizar `@supabase/supabase-js`

**Contexto:**
`frontend/package.json:32` tem `2.45.4`. Current estável ~2.56. Sem CVEs, mas bugs de auth corrigidos (ex: race no `onAuthStateChange` que pode ter relação com o fallback em S0.1).

**Arquivos:**
- `frontend/package.json`
- `frontend/package-lock.json`

**Mudança:**
```bash
cd frontend
npm i @supabase/supabase-js@latest @supabase/ssr@latest
```
Ler CHANGELOG 2.45 → 2.56+ antes. Testar auth flow.

**Validação:**
- `npm run build` passa.
- Login/logout/refresh/expiração funcionam.

**Depende de:** S1.4 (já instala `@supabase/ssr` — aqui é só subir versão).

---

### S3.6 — Sentry: reativar ou remover stub

**Contexto:**
`frontend/lib/monitoring.ts` tem `captureException` como no-op; Sentry foi comentado por conflito de build. Hoje `captureException(e)` em 5+ lugares cria falso senso de observabilidade.

**Arquivos:**
- `frontend/lib/monitoring.ts` (reimplementar ou deletar)
- `frontend/sentry.client.config.ts` / `sentry.server.config.ts` (se reativar)
- Imports em `AuthContext`, `api.ts`, `DoubtForm.tsx` (ajustar)

**Mudança (escolher uma):**
- **A (reativar):** `npx @sentry/wizard@latest -i nextjs`, scrubbar headers Authorization no `beforeSend`. Código em `SOLUCOES.md#4.3`.
- **B (remover):** deletar `monitoring.ts`, `grep -rn 'captureException\|monitoring' frontend/` e remover todas as chamadas.

**Validação:**
- **A:** jogar `throw new Error('sentry-test')` numa página e ver evento no dashboard Sentry.
- **B:** `grep -rn 'captureException' frontend/` → zero.

**Depende de:** nenhum.

---

### S3.7 — `dangerouslySetInnerHTML` em SVG/theme

**Contexto:**
`frontend/app/layout.tsx:32` (script inline de tema) e `frontend/app/login/page.tsx:45-52` (SVGs). Conteúdo é estático → seguro hoje, mas estabelece padrão ruim e não ajuda a análise estática de CSP.

**Arquivos:**
- `frontend/app/layout.tsx`
- `frontend/app/login/LoginForm.tsx` (após S2.6; ou o próprio `login/page.tsx` se não fez ainda)
- `frontend/public/theme-init.js` (criar)

**Mudança:** SVGs → JSX direto. Script de tema → arquivo em `public/` carregado via `<Script strategy="beforeInteractive" src="/theme-init.js" />` (tira `dangerouslySetInnerHTML`, permite remover `'unsafe-inline'` do script-src no futuro).

**Validação:**
- `grep -rn 'dangerouslySetInnerHTML' frontend/app/` → zero.
- Tema light/dark continua funcionando no first paint.

**Depende de:** S2.6 (se quiser mexer no LoginForm já dividido).

---

## Cross-sprint — Ordem sugerida

```
S0.1  ─┐
S0.2   ├── Sprint 0 (2 dias)
S0.3  ─┘

S1.1  ─┐
S1.2   │
S1.3   ├── Sprint 1 (1 semana)  — S1.4 depende do S1.3
S1.4   │
S1.5   │
S1.6  ─┘

S2.1  ─┐
S2.2   │
S2.3   │
S2.4   │
S2.5   ├── Sprint 2 (2 semanas) — S2.6 espera S0.1/S1.2; S2.7 espera S2.5
S2.6   │
S2.7   │
S2.8  ─┘  (S2.8 espera S0.1)

S3.1  ─┐   (espera S1.1 e S2.7)
S3.2   │
S3.3   │
S3.4   ├── Sprint 3 (1 semana)
S3.5   │   (S3.5 espera S1.4)
S3.6   │
S3.7  ─┘   (S3.7 espera S2.6)
```

---

## Como jogar pro IDE agent

Pra cada tarefa:

1. Abre o chat do agente na IDE.
2. Cola o bloco **inteiro** (ID + Contexto + Arquivos + Mudança + Validação).
3. Acrescenta a linha final: *"Siga exatamente o escopo. Não refatore fora dos arquivos listados. Rode a validação no final e me mostra o output."*
4. Revisa o diff antes do commit.
5. Abre PR com o ID da tarefa no título: `[S1.3] Add server-side middleware for route protection`.

**Anti-pattern:** não pedir pro agente fazer duas tarefas no mesmo prompt — ele mistura contexto e a validação vira impossível de isolar.

---

## Resumo numérico

| Sprint | Tarefas | Dias estimados | Risco |
|---|---|---|---|
| 0 | 3 | 1–2 | **Crítico** — vulns ativas |
| 1 | 6 | 5–7 | Alto — exposição de infra, token em localStorage |
| 2 | 8 | 10–14 | Médio — dedup + UX |
| 3 | 7 | 5–7 | Baixo — polish |
| **Total** | **24** | **21–30 dias úteis** | |
