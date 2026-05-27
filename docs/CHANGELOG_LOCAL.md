# SL Academy - Registro Local de Mudanças

Este arquivo documenta as alterações feitas durante a preparação local do projeto.
Ele existe para facilitar revisão pelo mantenedor original antes de qualquer commit ou PR.

## Regras deste acompanhamento

- Não fazer commits sem pedido explícito.
- Não commitar arquivos `.env`, credenciais ou secrets.
- Aplicar migrations via Supabase CLI, nunca manualmente no painel.
- Registrar aqui mudanças de schema, runtime, segurança e comportamento visível.

## 2026-05-27

### Banco de dados e migrations

- Migrations aplicadas no Supabase Cloud usando `npx supabase db push --db-url "$DATABASE_URL"`.
- Histórico remoto validado com `npx supabase migration list --db-url "$DATABASE_URL"`.
- `dry-run` final retornou `Remote database is up to date.`
- Renomeadas migrations duplicadas com versão `002` para versões únicas:
  - `supabase/migrations/002_add_consent_timestamp.sql` -> `supabase/migrations/0020_add_consent_timestamp.sql`
  - `supabase/migrations/002_rls_policies_fixed.sql` -> `supabase/migrations/0021_rls_policies_fixed.sql`
- Reparado histórico remoto de migrations:
  - `002` marcado como reverted
  - `0020` marcado como applied
- Corrigido SQL inválido em `supabase/migrations/006_test_helper_functions.sql`:
  - delimitadores `AS $ ... $` trocados por `AS $$ ... $$`
- Corrigida ordem em `supabase/migrations/020_refactor_shift_swap_states.sql`:
  - policy dependente de `shift_swap_requests.status` agora é removida antes do `DROP COLUMN status`
- Ajustada migration `supabase/migrations/025_fix_security_warnings.sql`:
  - removida tentativa de alterar `prevent_audit_delete()` antes da função existir
- Ajustada migration `supabase/migrations/031_immutable_audit_logs.sql`:
  - `prevent_audit_delete()` agora recebe `search_path` logo após ser criada

### Execução local

- Identificados e encerrados processos stale de `uvicorn` que ocupavam a porta `8000`.
- Identificados e encerrados processos stale de `next dev`.
- Cache local `frontend/.next` removido para corrigir chunks antigos do Next.js.
- Service worker/cache do navegador identificado como causa provável dos erros de chunk/MIME vistos no Chrome.

### Frontend - autenticação em páginas públicas

- Alterado `frontend/lib/contexts/AuthContext.tsx`.
- Antes: o `AuthProvider` chamava `/api/auth/me` no carregamento de qualquer rota, inclusive a landing pública.
- Depois: rotas públicas não chamam `/api/auth/me` quando não existe o cookie `sl_session_presence`.
- Rotas públicas tratadas como auth opcional:
  - `/`
  - `/login`
  - `/login-gestor`
  - `/privacy`
  - `/terms`
  - `/auth/accept-invite`
- Se `sl_session_presence` existir, o frontend ainda chama `/api/auth/me` para hidratar usuário logado.
- Objetivo: evitar `401 Unauthorized` esperado na landing pública sem enfraquecer a proteção das rotas privadas.

### Validação local

- `npx eslint --fix lib/contexts/AuthContext.tsx` executado sem erros.
- Home aberta em Chrome limpo/headless sem cookies:
  - nenhum request para `/api/auth/me`
  - nenhum erro de console
- `npx tsc --noEmit` ainda falha por erros preexistentes em `__tests__/lib/api.test.ts`:
  - `Property 'details' does not exist on type 'ApiError'`
  - não relacionado à mudança de autenticação.

### Seed local de usuários de teste

- Atualizado `backend/scripts/create_test_users.sql`.
- O script anterior estava incompatível com o schema atual:
  - tentava inserir colunas inexistentes em `public.hospitals` (`cnpj`, `address`, `city`, `state`, `phone`, `email`, `active`, `updated_at`)
  - não preenchia `raw_user_meta_data.hospital_id`, fazendo o trigger `handle_new_user()` tentar criar `profiles` com `hospital_id = NULL`
  - tentava escrever em colunas geradas do Supabase Auth (`auth.users.confirmed_at`, `auth.identities.email`)
- O script novo:
  - cria ou reutiliza `Hospital Teste`
  - cria ou atualiza `auth.users`
  - garante `auth.identities`
  - faz upsert em `public.profiles`
  - é idempotente
- Usuários criados/validados:
  - gestor: `gestor@teste.com` / `teste123` / role `manager`
  - médico: `medico@teste.com` / `teste123` / role `doctor`
- Validação:
  - script executado duas vezes com sucesso
  - login gestor retornou HTTP 200 em `/api/auth/login/gestor`
  - login médico retornou HTTP 200 em `/api/auth/login/medico`

### Observações de segurança

- `register_migrations.py` contém uma connection string hardcoded e não foi usado.
- Recomenda-se remover esse script do fluxo ou substituir por leitura segura de variável de ambiente antes de qualquer commit.

### Correções de contrato app/schema em investigação

- Reproduzido `500` em `GET /api/lessons` com Bearer JWT válido.
- Causa confirmada: backend/frontend usam `lessons.position`, mas o banco atual tinha apenas `lessons."order"`.
- Adicionada migration `supabase/migrations/035_schema_contract_compatibility.sql`:
  - adiciona `lessons.position`
  - backfill de `position` a partir de `"order"`
  - trigger mantém `position` e `"order"` sincronizados
  - preserva `"order"` por compatibilidade com dados/consultas antigas
  - adiciona metadados de resposta em `doubts`: `answered_by_name` e `answered_at`
- Ajustados usos legados de ordenação:
  - `backend/api/routes/tracks.py` agora ordena lessons por `position`, com fallback para `"order"`
  - `backend/scripts/warm_cache.py` usa `position`
- Ajustado `backend/api/routes/doubts.py`:
  - remoção do filtro por `doubts.hospital_id`, coluna que não existe no schema base
  - validação de hospital passa a ser feita via join `doubts -> lessons -> tracks`

### Correção de sessão local sem Redis

- Reproduzido cenário em que `/api/auth/me` retornava 200, mas endpoints com banco (`/api/tracks`, `/api/doubts`, `/api/occupational/alerts`) retornavam 401 usando apenas cookie.
- Causa: o cookie contém a sessão do usuário, mas o access token do Supabase era salvo somente no Redis; com Redis indisponível, `get_db()` não tinha token para aplicar RLS.
- Ajustado `backend/utils/session.py`:
  - se o access token não puder ser salvo no Redis, ele fica dentro do cookie criptografado/httpOnly como fallback
  - no refresh, o token só é removido do cookie se for persistido com sucesso no Redis
- Ajustado `backend/core/config.py`:
  - `REDIS_URL` continua suportado
  - quando `REDIS_URL` não existir, o app monta a URL a partir de `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB` e `REDIS_PASSWORD`
  - isso alinha o código ao `.env` local atual, que usa campos separados de Redis

### SPEC de segurança triada

- Reescrita `.lionclaw/Security/SPECsecurity-20260527_104103.md`.
- Removidos itens classificados como ruído ou overengineering imediato.
- Mantidos apenas itens de falha real:
  - drift de schema em `lessons.position`
  - sessão por cookie sem Redis
  - drift em metadados de dúvidas respondidas
  - validação multi-tenant em questions/admin
  - gaps de RLS
  - enum legado de shift swap
  - rejeição de swap não atômica
  - fluxos duplicados de swap
  - validações hard fail-open
  - exclusão de conta com client inadequado
  - rate limit em endpoints de custo/IA
  - chamadas sync em rotas async como risco de concorrência

### Validação após correções

- Migration `035_schema_contract_compatibility.sql` aplicada com `npx supabase db push --db-url "$DATABASE_URL"`.
- `npx supabase migration list --db-url "$DATABASE_URL"` mostra versão `035` aplicada local/remoto.
- Colunas confirmadas no banco:
  - `lessons.position`
  - `lessons."order"` preservada
  - `doubts.answered_by_name`
  - `doubts.answered_at`
- Endpoints com Bearer JWT retornaram HTTP 200:
  - `/api/tracks`
  - `/api/lessons`
  - `/api/doubts?status=pending`
  - `/api/occupational/alerts?acknowledged=false`
- Endpoints com cookie de sessão retornaram HTTP 200 após novo login:
  - `/api/auth/me`
  - `/api/tracks`
  - `/api/lessons`
  - `/api/doubts?status=pending`
  - `/api/occupational/alerts?acknowledged=false`
- Proxy do Next em `localhost:3000` retornou HTTP 200 com cookie:
  - `/api/doubts?status=pending`
  - `/api/occupational/alerts?acknowledged=false`
- Validação Python:
  - `backend/.venv/bin/python -m black --line-length 100 ...`
  - `backend/.venv/bin/python -m flake8 ... --max-line-length=100 --ignore=E501,W503`
  - `backend/.venv/bin/python -m py_compile ...`
- Redis local:
  - `redis-cli ping` retornou `PONG`
  - `settings.redis_url` resolveu para `redis://localhost:6379/0`
  - novo login gravou chave `session_token:*` no Redis
  - `/api/tracks` e `/api/lessons` retornaram HTTP 200 usando cookie

### Correções de segurança reais - lote 2

- Adicionada migration `supabase/migrations/036_security_real_fixes.sql`:
  - cria RPC `reject_shift_swap_atomic(...)`
  - corrige policy SELECT de `shift_swap_requests` para gestores respeitarem `hospital_id`
  - corrige policy DELETE de `shift_swap_requests` para incluir `hospital_id`
  - corrige SELECT/INSERT de `lesson_feedbacks` com validação via `lessons -> tracks`
  - restringe SELECT/UPDATE de `micro_learning_tasks` por médico próprio ou gestor do hospital
  - restringe SELECT de `burnout_alerts` por médico próprio ou gestor do hospital
  - adiciona trigger de proteção para mudanças indevidas de role em `profiles`
- Adicionada migration `supabase/migrations/037_tighten_profile_and_swap_update_policies.sql`:
  - corrige `WITH CHECK` de update em `shift_swap_requests` para manter `hospital_id`
  - reforça que mudança de `profiles.role` deve passar por backend admin/service-role
- Ajustado `backend/api/routes/questions.py`:
  - rotas admin agora validam hospital da lesson/question antes de usar service-role
  - respostas cross-tenant usam 404 para não revelar existência do recurso
- Ajustado `backend/api/routes/auth.py`:
  - exclusão de conta usa `get_admin_db()`/service-role para `auth.admin.delete_user`
  - deleções/anônimizações de dados pessoais também usam service-role
  - auditoria da exclusão não tenta inserir `user_id` já removido de `auth.users`
  - login trocado de `urllib.request` síncrono para `httpx.AsyncClient`
  - falhas do Supabase Auth deixam de logar body bruto de resposta
- Ajustado `backend/api/routes/shift_swap.py`:
  - rejeição de troca usa RPC atômica `reject_shift_swap_atomic`
- Ajustado `backend/api/routes/rostering.py`:
  - chat IA recebe rate limit
  - mutações legadas de swap em `/api/rostering/swaps*` retornam `410 Gone`
- Ajustado `backend/services/rostering_service.py`:
  - status legado `"pending"` trocado por `PENDING_MANAGER`
  - validação de credenciais passa a falhar fechado quando não consegue validar
  - removida leitura de `profiles.email`, coluna ausente no schema atual
- Ajustado `backend/services/shift_swap_service.py`:
  - validações hard de escala passam a falhar fechado em erro de consulta
  - removida dependência de `profiles.specialty`, coluna ausente no schema atual
- Ajustado `backend/api/routes/youtube.py`:
  - `/api/youtube/info` agora usa rate limit por IP já existente
- Ajustado frontend legado de rostering:
  - `frontend/hooks/useRostering.ts` cria swaps via `/api/shift-swap/request`
  - `frontend/components/rostering/SwapHistoryTable.tsx` entende os status novos (`PENDING_MANAGER`, `APPROVED_MANUAL`, etc.)
  - `frontend/app/manager/rostering/page.tsx` remove prop não usada no histórico
- Atualizados testes:
  - `backend/tests/test_shift_swap_service.py`
  - `backend/tests/test_rostering_service.py`

### Validação do lote 2

- `npx supabase db push --db-url "$DATABASE_URL"` aplicou migrations `036` e `037`.
- `npx supabase db push --db-url "$DATABASE_URL" --dry-run` retornou `Remote database is up to date`.
- `npx supabase migration list --db-url "$DATABASE_URL"` mostra migrations até `037` aplicadas local/remoto.
- Policies RLS conferidas no banco para:
  - `shift_swap_requests`
  - `lesson_feedbacks`
  - `micro_learning_tasks`
  - `burnout_alerts`
  - `profiles`
- Validação HTTP local:
  - `/health` retornou 200
  - `/api/tracks` retornou 200 com cookie
  - `/api/lessons` retornou 200 com cookie
  - `/api/doubts?status=pending` retornou 200 com cookie
  - `/api/occupational/alerts?acknowledged=false` retornou 200 com cookie
  - `/api/rostering/chat` retornou 200 com cookie
  - `POST /api/rostering/swaps` retornou 410
  - `/api/lessons/{fake}/questions/admin` retornou 404
  - novo login gestor via fluxo `httpx.AsyncClient` retornou 200
  - `/api/auth/me` e `/api/lessons` retornaram 200 após esse login
- Backend:
  - `black` executado nos arquivos Python alterados
  - `flake8` passou nos arquivos Python alterados
  - `py_compile` passou nos arquivos Python alterados
  - `pytest tests/test_shift_swap_service.py tests/test_rostering_service.py -q` retornou `31 passed`
- Frontend:
  - `npx eslint --fix hooks/useRostering.ts components/rostering/SwapHistoryTable.tsx app/manager/rostering/page.tsx` passou
  - `npx tsc --noEmit` ainda falha por erro preexistente em `__tests__/lib/api.test.ts` (`ApiError.details`)

### Correção de conflito de autenticação no navegador

- Sintoma observado na tela de Escala Operacional:
  - `GET /api/schedule?week_start=2026-05-25` retornava 500 no browser.
  - A mesma rota retornava 200 via cookie de sessão limpo.
- Causa confirmada:
  - o frontend podia enviar um `Authorization: Bearer` antigo/inválido do Supabase junto com o cookie httpOnly válido do backend.
  - `SessionValidationMiddleware` autenticava o request pelo cookie, mas `get_db()` priorizava o Bearer ao criar o client Supabase.
  - resultado: `current_user` vinha da sessão correta, enquanto as queries RLS usavam outro token ou um token inválido.
- Ajuste em `backend/core/database.py`:
  - `get_db()` agora usa primeiro a sessão já validada pelo middleware.
  - `Authorization: Bearer` continua suportado para chamadas diretas/mobile quando não há sessão de cookie.
- Validação:
  - antes: cookie válido + `Authorization: Bearer stale.invalid.token` retornava 500 em `/api/schedule`.
  - depois: o mesmo cenário retorna 200 usando a sessão validada.
  - `black`, `flake8` e `py_compile` passaram em `backend/core/database.py`.

### Correção na seleção de plantões para troca

- Sintoma observado na tela de Troca de Plantão:
  - o frontend permitia selecionar plantão da data atual.
  - o backend recusava a criação com HTTP 400: `Swap requests can only be made for future shifts`.
- Ajuste em `frontend/app/shifts/swap/page.tsx`:
  - o filtro de plantões disponíveis mudou de `slot_date >= hoje` para `slot_date > hoje`.
  - a UI passa a exibir apenas plantões realmente futuros, alinhada com a regra do backend.
- Validação:
  - `npx eslint --fix app/shifts/swap/page.tsx` passou.
- Observação de teste:
  - um swap criado durante diagnóstico (`reason = teste diagnostico`) foi removido.
  - o slot de `2026-05-28 afternoon` foi restaurado para o usuário `Médico Teste`.

### Hardening de segurança - revisão geral

- Removida credencial hardcoded de `register_migrations.py`:
  - o script agora exige `DATABASE_URL` via variável de ambiente.
  - a credencial antiga deve ser considerada exposta e rotacionada.
- Atualizado `.gitignore`:
  - adiciona `backend/.envss`, arquivo local que continha segredos reais e não estava ignorado.
  - adiciona `.agents/`, `.codex/` e `.lionclaw/` para evitar commit de artefatos locais de agentes/ferramentas.
- Adicionada e aplicada migration `supabase/migrations/038_lock_profile_privilege_fields.sql`:
  - bloqueia updates diretos via client autenticado em `profiles.role`, `profiles.hospital_id`, `profiles.is_focal_point` e `profiles.deleted_at`.
  - mudanças confiáveis continuam passando pelo backend admin com service-role.
- Validação:
  - `npx supabase db push --db-url "$DATABASE_URL"` aplicou a migration `038`.
  - `npx supabase db push --db-url "$DATABASE_URL" --dry-run` retornou `Remote database is up to date`.
  - tentativa direta pelo REST Supabase de alterar `profiles.hospital_id` com JWT de usuário retornou `403` com `Profile privilege fields must use the admin API`.
- Ajustado `backend/api/routes/upload.py`:
  - URLs assinadas de vídeo agora normalizam o path dentro do prefixo `hospital_id/`.
  - paths vazios, absolutos, com `..` ou segmentos vazios retornam 400.
  - evita que um gestor assine upload/leitura para objetos fora do tenant no bucket `videos`.
- Validação do upload:
  - `black`, `flake8` e `py_compile` passaram em `backend/api/routes/upload.py`.
  - helper de path validado para prefixar `hospital_id/` e rejeitar `../x.mp4`.
- Ajustado `backend/api/routes/monitoring.py`:
  - checks de `health/readiness` deixam de usar service-role e passam a usar anon client para testar conectividade.
  - `black`, `flake8` e `py_compile` passaram no arquivo.
- Ajustado `frontend/public/sw.js`:
  - service worker deixa de cachear respostas de `/api/*` no Cache Storage genérico.
  - reduz risco de dado autenticado antigo aparecer após logout/troca de usuário no mesmo navegador.
  - `node --check frontend/public/sw.js` passou.
  - `npx eslint --fix public/sw.js` não teve erros, apenas warnings preexistentes de console/variável não usada.
- Itens ainda pendentes após a revisão:
  - rotacionar chaves encontradas em arquivos locais/tracked history.
  - revisar dependências sinalizadas por `npm audit`.

### Correção de requests protegidos após logout

- Sintoma observado:
  - após sair da conta e voltar para a tela de login, o console ainda mostrava `401` em `GET /api/test-attempts/lessons/{lesson_id}/attempts`.
- Causa:
  - os dashboards de médico/gestor podiam continuar executando loaders assíncronos iniciados antes do logout.
  - quando o backend invalidava a sessão, esses loaders antigos ainda tentavam consultar tentativas de testes.
- Ajustes:
  - `AuthContext.logout()` agora limpa o usuário local e o cookie de presença antes de aguardar a resposta do backend.
  - `frontend/app/dashboard/page.tsx` aborta loaders de plantões e estatísticas quando o usuário sai ou a página desmonta.
  - `frontend/app/manager/dashboard/page.tsx` aborta o carregamento de KPIs/engajamento quando o usuário sai ou a página desmonta.
  - `fetchApi()` preserva `AbortError` como cancelamento real, sem converter em erro genérico de API.
  - APIs de tracks/lessons/test attempts/schedule/indicators/occupational passaram a aceitar `RequestInit` opcional para uso de `AbortSignal`.
- Validação:
  - `npx eslint --fix app/dashboard/page.tsx app/manager/dashboard/page.tsx lib/api/client.ts lib/api/tracks.ts lib/api/schedule.ts lib/api/indicators.ts lib/contexts/AuthContext.tsx` passou sem erros.
  - `npx tsc --noEmit` ainda falha apenas no erro preexistente de `__tests__/lib/api.test.ts` sobre `ApiError.details`.

### Correção do link do logo na área autenticada

- Sintoma observado:
  - ao clicar no logo `SL Academy` na sidebar, o usuário autenticado era levado para a home pública (`/`), dando impressão de logout.
- Ajuste em `frontend/components/Sidebar.tsx`:
  - médicos agora são enviados para `/dashboard`.
  - gestores agora são enviados para `/manager/dashboard`.
  - `/` fica apenas como fallback caso não exista usuário carregado.

### Limpeza de arquivos sem uso confirmado

- Removidos artefatos/legados que não eram referenciados pelo app:
  - `openapi_temp.json`
  - `frontend/lib/api_legacy.ts`
  - `register_migrations.py`
  - `backend/scripts/apply_test_migration.py`
  - `backend/scripts/fix_questions_rls.sql`
  - `backend/.dependencies-installed`
- Removidos caches locais gerados:
  - `__pycache__/`
  - `backend/.pytest_cache/`
  - arquivos `*.pyc`
- Mantidos por enquanto os diretórios de ferramentas/agentes (`.claude/`, `.gemini/`, `.lionclaw/`, `.agents/`) para não apagar material que pode ser decisão do dono do repositório.
