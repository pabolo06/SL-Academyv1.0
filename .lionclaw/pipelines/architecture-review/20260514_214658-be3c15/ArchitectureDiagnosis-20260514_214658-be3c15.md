# Architecture Diagnosis: SL Academy Platform (Oslo)
**Data:** 2026-05-15
**Run:** 20260514_214658-be3c15
**Candidato escolhido:** C2 — `middleware/auth.py`: `_validate_sync` Monolitica

## Causa raiz

`_validate_sync` e uma closure monolitica de ~180 linhas (linhas 127-306) que encapsula 4 responsabilidades distintas — JWT decode local, auth remoto Supabase, cache Redis, e lookup de perfil no DB — sem nenhum seam interno entre elas. Como roda sincronamente dentro de `run_in_executor`, nao pode usar o Redis client async compartilhado de `core/cache.py`, forcando criacao inline de nova conexao Redis (`redis.from_url()`) a cada request Bearer. A ausencia de seams torna cada responsabilidade intestavel em isolamento: todos os 3 arquivos de teste do projeto contornam o middleware inteiro via patch global (`patch("middleware.auth.session_manager.get_session")`), deixando o caminho Bearer — que serve clientes mobile e chamadas API diretas — com zero cobertura de teste.

## Evidencias por arquivo

### backend/middleware/auth.py:127-306
- **Finding:** Closure `_validate_sync` com 180 linhas que mistura 4 responsabilidades: (1) JWT decode multi-tentativa, (2) fallback remoto Supabase via urllib, (3) cache Redis com client inline, (4) lookup de perfil no DB via `Database.get_anon_client()`. Nenhuma dessas responsabilidades e extraida para funcao separada ou recebe dependencias via parametro.
- **Impact:** Impossivel testar qualquer uma das 4 fases em isolamento. Qualquer bug numa fase (ex: Redis timeout) pode mascarar o resultado de outra fase (ex: JWT decode bem-sucedido). O middleware e o unico ponto de autenticacao da plataforma — afeta 117 call sites em 17 routers.

### backend/middleware/auth.py:163-184
- **Finding:** Loop de 3 tentativas de decode JWT com opcoes progressivamente mais fracas: tentativa 1 (`audience="authenticated"`), tentativa 2 (`verify_aud=False`), tentativa 3 (`verify_aud=False, verify_exp=False, verify_iss=False`). Se o token estiver expirado, a tentativa 1 falha por expiracao, mas a tentativa 3 re-decodifica com `verify_exp=False` — aceitando silenciosamente o token expirado como valido.
- **Impact:** Risco de seguranca: tokens expirados podem ser aceitos sem qualquer log de advertencia especifica. A decisao de aceitar tokens expirados esta enterrada num loop generico, nao numa politica explicita e documentada.

### backend/middleware/auth.py:237-247
- **Finding:** `_redis_client = _redis_lib.from_url(settings.redis_url, decode_responses=True, socket_connect_timeout=1)` — cria nova conexao Redis sincrona a cada chamada Bearer. O client nunca e fechado explicitamente (sem `_redis_client.close()`, sem context manager). O projeto ja possui um Redis client compartilhado com pooling em `core/cache.py` (linhas 41-50), mas este e async (`redis.asyncio`) e nao pode ser usado dentro da closure sincrona.
- **Impact:** Leak de conexoes Redis em producao. Cada request Bearer cria uma nova conexao TCP com o Redis, acumulando file descriptors ate atingir o limite do processo. Em ambiente Railway com multiplas replicas, o problema se multiplica.

### backend/middleware/auth.py:206-218
- **Finding:** Fallback remoto usa `urllib.request.urlopen` (stdlib) em vez de `httpx` (ja presente no projeto). Nao ha pool de conexoes HTTP, nenhum retry, e o import e feito inline (`import urllib.request as _urllib`). Cada chamada de fallback cria nova conexao TCP + TLS handshake com o Supabase.
- **Impact:** Latencia elevada no fallback (TCP+TLS a cada request); sem reuso de conexao; sem observabilidade (sem logging de tempo de resposta do remoto).

### backend/middleware/auth.py:308-312
- **Finding:** `await asyncio.wait_for(asyncio.get_running_loop().run_in_executor(None, _validate_sync), timeout=10.0)` — timeout unico de 10s cobre toda a cadeia: JWT local (0ms de rede) + Supabase remoto (ate 5s) + Redis (ate 1s) + DB (indeterminado). Impossivel saber qual fase causou o timeout.
- **Impact:** Debugging de timeouts em producao se torna guesswork. Um Supabase lento (4.5s) consome o budget, e o DB lookup subsequente pode estourar o timeout sem que o operador saiba onde esta o gargalo.

### backend/middleware/auth.py:128-131, 146, 159, 206, 219, 239, 286
- **Finding:** 12 imports inline dentro da closure: `json` (3 vezes como `_json`), `os`, `base64`, `jose.jwt`, `urllib.request`, `core.config.settings` (2 vezes), `core.secrets.JWT_SECRET_RESOLVED`, `redis`. Esses imports obscurecem as dependencias reais da funcao e impedem analise estatica (linters, type checkers) de detectar dependencias.
- **Impact:** Onboarding dificultado — um novo desenvolvedor precisa ler 180 linhas para descobrir que a funcao depende de jose, urllib, redis, Supabase, base64 e core/config.

### backend/core/cache.py:17-50
- **Finding:** Redis client compartilhado ja existe: `_redis_client` e inicializado uma unica vez via `redis.asyncio.from_url()` com pooling e circuit-breaker (`_redis_disabled`). O middleware de auth ignora esse client e cria o proprio inline porque `_validate_sync` roda sincrona.
- **Impact:** Dois caminhos paralelos de acesso ao Redis no sistema: um com pooling e graceful degradation (cache.py), outro sem nenhum dos dois (auth.py). Inconsistencia operacional.

### backend/tests/test_rostering_routes.py:33-60, backend/tests/test_sprint0_routes.py:30-55, backend/tests/test_shift_swap_routes.py:95-148
- **Finding:** `MOCK_DOCTOR`, `MOCK_MANAGER` e `_auth_patches()` sao copy-paste identicos em 3 arquivos de teste. Todos contornam o middleware via `patch("middleware.auth.session_manager.get_session", return_value=user)`. Nenhum teste exercita o caminho `_get_session_from_bearer` ou `_validate_sync`.
- **Impact:** O caminho Bearer JWT — unico caminho usado por clientes mobile e integracao API — tem cobertura de teste ZERO. A duplicacao de boilerplate auth entre testes mostra falta de um test fixture reutilizavel, consequencia direta da ausencia de seams no middleware.

## Call sites afetados
- **17 routers** com **117 ocorrencias** de `get_current_user` ou `require_role` dependem de `request.state.session` injetado pelo `SessionValidationMiddleware`
- Arquivos afetados: `auth.py`, `tracks.py`, `lessons.py`, `questions.py`, `test_attempts.py`, `doubts.py`, `indicators.py`, `ai.py`, `upload.py`, `admin.py`, `schedule.py`, `shift_swap.py`, `cdss.py`, `rostering.py`, `watcher.py`, `occupational.py`, `monitoring.py`
- `core/database.py:get_db()` (linhas 44-73) tambem le `request.state.session` para obter `access_token`
- `utils/rate_limiter.py` (linha 114) le `request.state.session` para identificar usuario

## Seams atuais
- **`session_manager.get_session(request)`:** Seam entre autenticacao por cookie e o middleware. Os testes fazem patch nesse ponto para injetar sessao fake. Funciona para o caminho cookie, mas nao cobre o caminho Bearer.
- **`JWT_SECRET_RESOLVED` (core/secrets.py:258):** Variavel de modulo resolvida no startup. Separa a deteccao de formato do segredo JWT do decode propriamente dito. Funciona como seam implicito — o middleware importa o valor pronto.
- **`Database.get_anon_client()` (core/database.py:39-41):** Seam de acesso ao banco. Usado pelo middleware para profile lookup. Pode ser mockado nos testes, mas o middleware nunca e testado diretamente, entao esse seam e inutilizado.
- **`request.state.session` (middleware/auth.py:82):** Seam de output — o resultado da autenticacao e injetado no request.state e consumido por `get_current_user` / `require_role`. Este seam funciona bem; o problema esta no lado de producao (input), nao no de consumo (output).

## Seams ausentes
- **Seam de JWT decode:** Nao existe funcao `decode_jwt_local(token, secret) -> Optional[dict]` extraida e injetavel. A logica de decode esta inline na closure, impedindo teste unitario do decode sem o resto do middleware.
- **Seam de auth remoto:** Nao existe funcao `fetch_remote_user(token, url, anon_key) -> Optional[dict]` que possa receber um HTTP client injetado. O `urllib.request` esta hardcoded inline.
- **Seam de Redis client:** Nao existe parametro para injetar um Redis client no middleware. O `redis.from_url()` e criado inline dentro da closure. Deveria existir um adapter que recebe o client por parametro (ou factory injetavel).
- **Seam de profile resolver:** Nao existe funcao `resolve_profile(user_id, token, db_client, redis_client) -> dict` separada. A logica de lookup + cache esta misturada com auth na mesma closure.

## Categoria de dependencias

| Dep | Categoria | Estrategia de teste recomendada |
|---|---|---|
| `python-jose` (JWT decode) | In-process | Teste unitario puro: `decode_jwt_local(token, secret)` com tokens fabricados |
| `core/secrets.JWT_SECRET_RESOLVED` | In-process | Valor fixo em fixture de teste |
| `core/config.settings` | In-process | Override via `pydantic-settings` env vars ou fixture |
| `session_manager` (Iron Session cookie) | In-process | Ja mockado nos testes existentes |
| Redis (cache de perfil) | Local-substituivel | `fakeredis` (sync) como substituto local; adapter recebe client por parametro |
| Supabase REST auth (`/auth/v1/user`) | Remoto mas proprio (Ports & Adapters) | Port `RemoteAuthVerifier` com adapter HTTP + adapter em memoria para teste |
| Supabase DB (tabela `profiles`) | Remoto mas proprio (Ports & Adapters) | Port `ProfileRepository` com adapter Supabase + adapter in-memory para teste |
| `urllib.request` (HTTP stdlib) | Verdadeiramente externo (dentro do contexto, wrapper de rede) | Substituir por adapter HTTP injetavel (httpx client passado como parametro) |

## Impacto em testes/manutencao/performance

### Testabilidade
- **Bearer path com ZERO testes:** O unico caminho de autenticacao para mobile e API externas nao tem um unico teste. Qualquer regressao nesse caminho so sera detectada em producao.
- **Boilerplate duplicado em 3 arquivos de teste:** `MOCK_DOCTOR`, `MOCK_MANAGER`, `_auth_patches()` sao copias identicas. Falta um `conftest.py` com fixtures reutilizaveis — consequencia direta de nao haver seam no middleware.
- **Custo de setup por teste:** Para testar qualquer rota autenticada, o teste precisa aplicar 2 patches (middleware + dependency) porque nao ha seam unico.

### Manutencao
- **Qualquer mudanca no fluxo de auth exige entender 180 linhas:** Nao ha funcoes com nomes descritivos. O desenvolvedor precisa ler toda a closure para localizar a fase relevante.
- **12 imports inline obscurecem dependencias:** Analise estatica (piright, mypy) nao detecta imports dentro de closures em muitos cenarios.
- **Adicionar novo provider de auth (ex: Azure AD, Auth0):** Exigiria adicionar mais codigo dentro da closure ja sobrecarregada, sem localizacao clara para o novo provider.

### Performance
- **Leak de conexoes Redis:** `redis.from_url()` sem pool cria conexao TCP nova a cada request Bearer. Em carga alta, isso esgota file descriptors.
- **urllib sem connection pool:** Cada fallback remoto paga TCP+TLS handshake completo (~200-400ms adicional vs connection reuse).
- **Timeout global de 10s:** Se o Supabase estiver lento (4s), o DB lookup pode estourar o budget restante (6s), causando timeout intermitente sem visibilidade de qual fase falhou.

## Riscos se nada for feito

1. **Seguranca — tokens expirados aceitos:** O loop de fallback com `verify_exp=False` (linha 169) aceita tokens JWT expirados sem nenhuma politica explicita. Esse comportamento pode se tornar uma vulnerabilidade conhecida e exploravel.

2. **Operacional — esgotamento de conexoes Redis:** A criacao inline de `redis.from_url()` sem pool e sem `close()` acumula conexoes a cada request Bearer. Em producao no Railway, sob carga de medicos acessando via mobile (todos Bearer), o limite de conexoes Redis sera atingido, causando falha cascata (rate limiter, cache, auth — todos dependem do mesmo Redis).

3. **Testabilidade deteriorante:** Cada novo arquivo de teste que precisa contornar auth vai copiar o mesmo boilerplate de `_auth_patches()` + `MOCK_DOCTOR`. Com 3 copias hoje e novos testes planejados (burnout analyzer, FHIR, occupational), o pattern se cristaliza e a divida de teste cresce.

4. **Onboarding mais lento:** Novos desenvolvedores precisam entender a closure de 180 linhas para saber como auth funciona. A ausencia de funcoes nomeadas e seams claros torna o middleware "leia-tudo-antes-de-qualquer-coisa", aumentando tempo de ramp-up.

5. **Observabilidade zero no caminho Bearer:** Nao ha metricas de qual fase (JWT local, remoto, Redis, DB) esta falhando ou lenta. Debugging em producao depende de logs genericos (`logger.warning`), nao de instrumentacao por fase.
