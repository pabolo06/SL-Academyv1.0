# Relatorio de Inspecao de Seguranca - Oslo / SL Academy

Data: 2026-07-03
Repositorio inspecionado: `C:\Users\pablo\dev\Oslo`
Modo: read-only sobre codigo, com criacao deste relatorio como artefato

## 1. Contexto recuperado da memoria

Memorias relevantes para orientar o proximo pipeline:

- A copia operacional para testes e pipelines e `C:\Users\pablo\dev\Oslo`, fora do OneDrive.
- A direcao de produto atual e gestor/admin: IA deve apoiar apenas gestor/admin, sem ajudar medico em decisoes clinicas, simulacoes ou conduta.
- CDSS, Watcher, Ocupacional e Burnout devem ficar fora dos fluxos ativos por enquanto, preservados como infraestrutura ou rotas restritas.
- O ultimo pipeline de 2026-07-02 reorganizou fluxos do painel gestor, principalmente escala/rostering, sem novas migrations ou endpoints.
- Ha backlog para um pipeline maior do painel gestor: dashboard acionavel, risco educacional por equipe, duvidas com SLA, trilhas integradas, equipe hospitalar como dossie gerencial e padronizacao visual/UX.
- `railway.cron.json` aparece deletado no working tree, mas havia memoria indicando que essa exclusao exigia confirmacao explicita e nao deveria ser assumida automaticamente.

## 2. Arquitetura real observada

Stack:

- Backend: FastAPI, Python 3.11, Supabase/PostgreSQL, RLS, Redis, Celery.
- Frontend: Next.js 14 App Router, React 18, TypeScript, Tailwind, Supabase JS, presence cookie visual.
- Deploy previsto: Railway para backend/worker, Vercel para frontend.

Backend:

- Entrada principal em `backend/main.py`.
- Middlewares globais:
  - `SessionValidationMiddleware` em `backend/main.py:146`.
  - `SecurityHeadersMiddleware` em `backend/main.py:147`.
  - `HTTPSRedirectMiddleware` em `backend/main.py:148`.
  - CORS com credenciais em `backend/main.py:149-156`.
- Rotas registradas em `backend/main.py:177-218`, incluindo auth, tracks, lessons, doubts, indicators, ai, admin, cdss, rostering, watcher, occupational, health e shift_swap.
- `get_db()` usa anon client autenticado com JWT do usuario para aplicar RLS, enquanto `get_admin_db()` usa service role em `backend/core/database.py`.
- Sessao backend fica em cookie criptografado/httpOnly e secure em producao, com fallback para access token dentro do cookie se Redis falhar (`backend/utils/session.py:134-156`).

Frontend:

- `frontend/middleware.ts` usa cookie de presenca `sl_session_presence` apenas como gate visual; o proprio arquivo declara que a seguranca real e no backend.
- API client principal usa `NEXT_PUBLIC_API_URL` em `frontend/lib/config.ts:6`.
- Proxy `/api/*` em `frontend/app/api/[...proxy]/route.ts` encaminha headers/cookies para backend.

Banco / RLS:

- Ha migrations de endurecimento recentes:
  - `supabase/migrations/036_security_real_fixes.sql`
  - `supabase/migrations/037_tighten_profile_and_swap_update_policies.sql`
  - `supabase/migrations/038_lock_profile_privilege_fields.sql`
- Elas reforcam isolamento por `hospital_id`, restringem funcoes SECURITY DEFINER a service_role e bloqueiam mudancas diretas em campos privilegiados de perfil.

## 3. Pontos fortes de seguranca encontrados

- Auth global no backend: todas as rotas nao publicas passam pelo middleware de sessao, salvo rotas explicitamente publicas.
- Documentacao OpenAPI desabilitada em producao (`backend/main.py:140-142`).
- Headers basicos presentes: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, CSP e HSTS em producao (`backend/main.py:88-110`).
- Rotas de IA gerencial estao restritas a `manager` (`backend/api/routes/ai.py` e `backend/api/routes/cdss.py` pelo scan de rotas).
- Watcher/Ocupacional estao com `require_role("manager")` nos endpoints ativos.
- RLS e triggers recentes protegem alteracao direta de `role`, `hospital_id`, `is_focal_point` e `deleted_at` por clientes autenticados (`supabase/migrations/038_lock_profile_privilege_fields.sql:8-36`).
- Endpoints administrativos que usam service role fazem checks de `hospital_id` antes de operar, por exemplo listagem e alteracao de usuarios em `backend/api/routes/admin.py:107-120` e `backend/api/routes/admin.py:460-494`.

## 4. Findings priorizados

### F-01 - Alto - Dependencias de producao com vulnerabilidades conhecidas

Evidencia:

- `npm audit --omit=dev --json` retornou 6 vulnerabilidades de producao: 5 altas e 1 moderada.
- Pacotes principais afetados:
  - `next@14.2.35`: multiplos advisories incluindo DoS, cache poisoning, SSRF em upgrades WebSocket e middleware/proxy bypass em alguns cenarios.
  - `xlsx@0.18.5`: prototype pollution e ReDoS, sem fix automatico via npm audit.
  - `lodash`, `picomatch`, `postcss`, `ws` como transitive/prod.

Risco:

- O projeto e exposto via frontend Vercel. Mesmo que nem todos os advisories sejam exploraveis na configuracao atual, `next` e componente de borda da aplicacao.
- `xlsx` e especialmente sensivel porque o produto tem fluxo de planilha/upload. Mesmo que o backend use `pandas/openpyxl`, o pacote existe no frontend e pode ser usado em parsing client-side.

Recomendacao para pipeline:

- Criar sprint dedicada de dependency hardening.
- Atualizar Next para a ultima versao segura compativel com App Router, preferindo caminho conservador dentro da major se existir patch seguro; se nao, planejar migração major.
- Remover ou substituir `xlsx` se nao for estritamente necessario no frontend. Preferir parsing backend controlado ou biblioteca mantida com patches disponiveis.

### F-02 - Alto - Rate limiter falha aberto quando Redis esta indisponivel

Evidencia:

- `backend/utils/rate_limiter.py:36-42`: quando `get_redis_client()` retorna `None`, a requisicao e permitida.
- `backend/utils/rate_limiter.py:53-58`: em erro de operacao Redis, tambem permite a requisicao.

Risco:

- Login, IA, uploads, duvidas, trocas de plantao e YouTube metadata dependem desses limites.
- Em indisponibilidade do Redis, o sistema perde protecao contra brute force, abuso de IA/upload e spam de endpoints caros.

Recomendacao para pipeline:

- Para rotas sensiveis, trocar fail-open por politica por classe de risco:
  - login, IA, upload e invite: fail-closed ou fallback local temporario com limite baixo.
  - endpoints menos criticos: fail-open aceitavel com alerta.
- Adicionar teste cobrindo comportamento esperado por rota.

### F-03 - Medio/Alto - Proxy frontend usa variavel `NEXT_PUBLIC_BACKEND_INTERNAL_URL` para destino server-side

Evidencia:

- `frontend/app/api/[...proxy]/route.ts:12-15` usa `process.env.NEXT_PUBLIC_BACKEND_INTERNAL_URL || 'http://localhost:8000'`.

Risco:

- Em Next.js, o prefixo `NEXT_PUBLIC_` indica variavel embutivel no bundle cliente. Mesmo que o arquivo seja server-side, o nome comunica semantica errada e pode expor uma URL interna por acidente em outros imports/logs/build.
- O fallback para `http://localhost:8000` em producao pode gerar comportamento inseguro ou indisponivel se a env faltar.

Recomendacao para pipeline:

- Renomear para `BACKEND_INTERNAL_URL`.
- Em producao, falhar explicitamente no build/runtime se a env nao estiver definida.
- Adicionar teste unitario simples para selecao de backend por ambiente.

### F-04 - Medio - Erros internos e PII aparecem em logs/respostas em alguns fluxos

Evidencia:

- `backend/api/routes/shift_swap.py:897-899` retorna `err_msg` completo em HTTP 500.
- `backend/api/routes/admin.py:292-295`, `backend/api/routes/admin.py:374-376`, `backend/api/routes/admin.py:444-456` logam email completo em fluxo de convite/reattach.
- `backend/api/routes/upload.py:80-82`, `backend/api/routes/upload.py:117-121`, `backend/api/routes/upload.py:256-260` logam `str(e)` em erros de storage/parsing.
- `backend/middleware/auth.py:374-380` loga exception do middleware com `exc_info=True`.

Risco:

- Logs podem capturar emails, paths internos, mensagens de storage/Supabase e detalhes de infraestrutura.
- O caso de `shift_swap.py:897-899` tambem vaza detalhe tecnico para o cliente.

Recomendacao para pipeline:

- Padronizar logger para `error_type`, `event`, `resource_id` e referencias truncadas.
- Nunca retornar exception crua em resposta HTTP.
- Introduzir teste de nao vazamento para endpoints sensiveis.

### F-05 - Medio - Upload de planilha depende de MIME/extension fallback no Windows

Evidencia:

- `backend/utils/file_validation.py:17-25` desativa `python-magic` no Windows.
- Fallback aceita `file.content_type` ou extensao em `backend/utils/file_validation.py:106-116`.
- `backend/api/routes/upload.py:215-275` parseia planilha em memoria e retorna os dados ao cliente.

Risco:

- No ambiente Windows de desenvolvimento, a validacao real de magic bytes nao acontece.
- Em producao Linux isso pode ser menos grave se `python-magic` estiver funcional, mas o comportamento diverge entre dev e prod.
- Retornar dados completos de planilha amplia impacto caso arquivo contenha PII indevida.

Recomendacao para pipeline:

- Tornar validacao independente do SO para CSV/XLSX com assinatura/estrutura minima real.
- Definir se o endpoint deve retornar os dados completos ou apenas preview/resultado importado.
- Adicionar limite tambem por colunas e tamanho de celula, nao apenas por linhas.

### F-06 - Medio - Health/readiness publicos consultam banco

Evidencia:

- `/api/monitoring/health` executa query em `hospitals` com anon client (`backend/api/routes/monitoring.py:49-78`).
- `/api/monitoring/readiness` executa query semelhante (`backend/api/routes/monitoring.py:139-152`).
- Essas rotas nao exigem `require_role`.

Risco:

- Nao vazam dados diretamente, mas expõem estado operacional da dependencia database para qualquer cliente.
- Podem ser usadas para reconhecimento e ruído operacional se expostas publicamente.

Recomendacao para pipeline:

- Manter `/health` e `/ping` simples para load balancer.
- Colocar readiness detalhada atras de segredo interno, IP allowlist, ou rota manager-only, conforme deploy.

### F-07 - Medio - `delete_swap_history` faz hard delete com service role e retorna detalhe cru em erro

Evidencia:

- `backend/api/routes/shift_swap.py:852-899`.
- Usa service role em `backend/api/routes/shift_swap.py:865-894`.
- Verifica `hospital_id`, `requester_id` e status antes do delete, mas retorna erro tecnico cru em `backend/api/routes/shift_swap.py:897-899`.

Risco:

- O check de autorizacao existe, entao nao parece quebra direta de isolamento.
- Mas hard delete de historico operacional pode prejudicar auditoria de escala/troca, especialmente em produto hospitalar.

Recomendacao para pipeline:

- Preferir soft delete/ocultacao para o usuario, preservando trilha de auditoria.
- Remover retorno de erro cru.

### F-08 - Baixo/Medio - `railway.cron.json` deletado no working tree

Evidencia:

- `git status --short` mostra `D railway.cron.json`.
- Memoria de 2026-07-02 registra que a exclusao nao foi aplicada por exigir confirmacao explicita.

Risco:

- Pode desativar rotinas agendadas ou causar divergencia entre Railway e repo se entrar em commit sem revisao.

Recomendacao para pipeline:

- Antes de qualquer pipeline com deploy/worker/cron, decidir explicitamente se a remocao sera mantida.

## 5. Observacoes sobre secrets

Arquivos de ambiente encontrados:

- `backend/.env`
- `frontend/.env.local`
- exemplos em backend/frontend

Conteudo nao foi exposto neste relatorio. A verificacao mascarada confirmou que `backend/.env` contem chaves reais esperadas como `SUPABASE_SERVICE_KEY`, `SUPABASE_JWT_SECRET`, `SESSION_SECRET_KEY`, `GROQ_API_KEY` e `OPENAI_API_KEY`. `.gitignore` cobre `.env`, `backend/.env` e `frontend/.env.local`.

Status:

- Nao encontrei secret real em arquivos rastreaveis pelo scan textual; os hits relevantes fora de `.env` eram exemplos, docs ou mocks de teste.
- Mesmo assim, antes de commit/PR, rodar scanner dedicado de secrets e revisar `git status` porque ha muitos arquivos novos no working tree.

## 6. Verificacoes executadas

Comandos executados:

- `git status --short`
- `rg --files`
- scans com `rg` para auth, service role, hospital_id, secrets, CORS, rate limiting, dangerous frontend APIs e RLS.
- `npm audit --json`
- `npm audit --omit=dev --json`
- `npm outdated --json`
- tentativa de `python -m pip_audit -r requirements.txt -f json`
- testes backend selecionados
- testes frontend selecionados

Resultados:

- Backend: `tests/test_role_restrictions.py` passou com 3 testes, cobrindo bloqueio de doctor em Watcher/Ocupacional/Micro-learning.
- Frontend: 3 suites passaram, 47 testes passaram, mas o comando retornou exit code 1 porque o threshold global de cobertura falhou no modo parcial.
- `pip-audit` nao esta instalado, entao dependencias Python nao foram auditadas automaticamente.
- Ambiente local reportado: Python 3.11.8, Node v25.8.0, npm 11.11.0. O `package.json` pede Node 20.x, entao ha divergencia de runtime para testes/frontend.

## 7. Recomendacao para o proximo pipeline

Tipo sugerido: pipeline de security hardening ou workflow dinamico focado.

Escopo minimo recomendado:

1. Atualizar dependencias frontend de producao, priorizando `next`, `postcss`, `ws`, `lodash` e decisao sobre `xlsx`.
2. Corrigir politica de rate limit quando Redis falha, por rota sensivel.
3. Trocar `NEXT_PUBLIC_BACKEND_INTERNAL_URL` por env server-only e remover fallback localhost em producao.
4. Sanear vazamento de erro/PII em logs e responses.
5. Endurecer upload de planilhas e reduzir retorno de dados completos quando nao necessario.
6. Decidir explicitamente o destino de `railway.cron.json`.

Gates humanos recomendados:

- Aprovar strategy de upgrade do Next, porque pode exigir major upgrade.
- Decidir manter ou substituir `xlsx`.
- Confirmar politica de fail-open/fail-closed do rate limiter por criticidade.
- Confirmar se cron/worker automatico continua desativado.

