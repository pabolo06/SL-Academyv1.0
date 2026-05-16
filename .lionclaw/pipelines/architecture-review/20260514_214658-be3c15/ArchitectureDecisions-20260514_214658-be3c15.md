# Architecture Decisions: Oslo/20260514_214658-be3c15

## Context
- **Selected candidate:** C2
- **Source files:**
  - C:\Users\pablo\OneDrive\Documentos\Oslo\.lionclaw\pipelines\architecture-review\20260514_214658-be3c15\ArchitectureMap-20260514_214658-be3c15.md
  - C:\Users\pablo\OneDrive\Documentos\Oslo\.lionclaw\pipelines\architecture-review\20260514_214658-be3c15\ArchitectureCandidates-20260514_214658-be3c15.md
  - C:\Users\pablo\OneDrive\Documentos\Oslo\.lionclaw\pipelines\architecture-review\20260514_214658-be3c15\ArchitectureDiagnosis-20260514_214658-be3c15.md

---

## D1 - Decomposição de `_validate_sync` em 3 funções com injeção de dependências
- **Pergunta:** Como decompor a closure `_validate_sync` (~180 linhas, 5 fases inline) em unidades testáveis separadas?
- **Opcoes consideradas:** A) 3 funções com DI explícita (`_decode_jwt_local`, `_fetch_remote_user`, `_resolve_profile`); B) Port & Adapter formal (`RemoteAuthVerifier` protocol + adapters); C) Manter monolítico
- **Decisao:** Opção A — extrair 3 funções com injeção explícita de dependências (redis_client e http_client passados como parâmetro). O orquestrador `_validate_sync` fica com ~30 linhas de fluxo de controle.
- **Razao:** Cria todos os seams ausentes diagnosticados com o menor salto de complexidade. Cada fase fica testável em isolamento. O Port & Adapter formal seria over-engineering para uma interface já estável.
- **Implica:** O redis_client e o http_client precisam ser resolvidos fora da closure (D2 tratará a estratégia do Redis client). Cada função recebe suas dependências por parâmetro — sem imports inline, sem criação de recursos internamente.
- **Timestamp:** 15:10

## D2 - Estratégia do Redis client para contexto síncrono
- **Pergunta:** Como resolver o Redis client para `_resolve_profile` sem recriar `redis.from_url()` a cada request Bearer?
- **Opcoes consideradas:** A) Sync connection pool em `core/cache.py` exposto como `get_sync_redis_client()`; B) Singleton lazy em `auth.py` (nível de módulo); C) Migrar `_get_session_from_bearer` para totalmente async
- **Decisao:** Opção A — adicionar um `_sync_redis_client` em `core/cache.py` ao lado do async, inicializado uma vez no startup com connection pool, exposto via `get_sync_redis_client()`. Injetado em `_resolve_profile` por parâmetro.
- **Razao:** Centraliza toda gestão de Redis em `core/cache.py`, aplica o mesmo padrão de circuit-breaker já existente, e elimina o leak de conexões. A opção C seria mais limpa mas exigiria refatorar `Database.get_anon_client()` (síncrono) — fora de escopo do C2.
- **Implica:** `core/cache.py` ganha uma função `get_sync_redis_client()` com lazy init e circuit-breaker análogo ao async. O orquestrador `_validate_sync` chama `get_sync_redis_client()` e passa o resultado para `_resolve_profile`. Nenhuma conexão Redis é criada dentro das funções filhas.
- **Timestamp:** 15:11

## D3 - Política para tokens JWT expirados em `_decode_jwt_local`
- **Pergunta:** O que fazer com o step 3 do loop de decode (`verify_aud=False, verify_exp=False, verify_iss=False`) que aceita silenciosamente tokens expirados?
- **Opcoes consideradas:** A) Remover step 3 — token expirado falha no decode local e cai no remote Supabase, que rejeita corretamente; B) Manter com detecção explícita de expiração + log WARNING + retorno None; C) Grace period configurável (aceita até N segundos após expiração)
- **Decisao:** Opção A — `_decode_jwt_local` tenta apenas steps 1 e 2 (com e sem verificação de audience). Se ambos falharem, retorna `None` e o orquestrador aciona `_fetch_remote_user`.
- **Razao:** Token expirado deve ser rejeitado. O remote Supabase é o árbitro correto para tokens inválidos. Manter `verify_exp=False` numa política implícita enterrada em loop é um anti-pattern de segurança — nenhum revisor consegue auditar essa decisão pelo código.
- **Implica:** `_decode_jwt_local` tem exatamente 2 tentativas de decode. Falha em ambas → retorna `None`. O fluxo de fallback para `_fetch_remote_user` passa a cobrir corretamente o caso de token expirado, que será rejeitado pelo Supabase com 401.
- **Timestamp:** 15:12

## D4 - Cliente HTTP para `_fetch_remote_user`
- **Pergunta:** Qual cliente HTTP usar para o fallback remoto Supabase, e onde ele deve viver, dado que `_fetch_remote_user` receberá o client por parâmetro (D1)?
- **Opcoes consideradas:** A) `httpx.Client` instanciado no `__init__` do `SessionValidationMiddleware` (ownership explícito pelo middleware); B) Singleton de módulo em `auth.py`; C) Manter `urllib` mas injetável por parâmetro (resolve testabilidade, não resolve performance)
- **Decisao:** Opção A — `self._http_client = httpx.Client(timeout=5.0)` no `__init__` do middleware, injetado em `_fetch_remote_user` pelo orquestrador `_validate_sync`.
- **Razao:** `httpx.Client` com connection pool elimina o custo de TCP+TLS por request no fallback remoto. O `__init__` do middleware é o lugar natural para ownership de recursos — o middleware é singleton na duração do app. Encaixa diretamente no modelo de DI da D1 sem criar dependência implícita de módulo.
- **Implica:** `SessionValidationMiddleware.__init__` inicializa `self._http_client`. O orquestrador `_validate_sync` recebe `self._http_client` como parâmetro (ou via closure capturando `self`) e o passa para `_fetch_remote_user(token, url, anon_key, http_client)`. Em testes, `_fetch_remote_user` pode receber um `httpx.Client` mockado ou um `httpx.MockTransport`.
- **Timestamp:** 15:13

## D5 - Observabilidade por fase com política de não-vazamento em logs
- **Pergunta:** O orquestrador `_validate_sync` deve logar por fase? Com quais restrições de segurança sobre o conteúdo dos logs?
- **Opcoes consideradas:** Logging estruturado por fase sem restrições (vaza PII); logging por fase com política explícita de redação; manter logging atual genérico
- **Decisao:** Logging estruturado por fase (`extra={"phase": "jwt_local"|"remote_supabase"|"redis_cache"|"profile_lookup"}`) com política de não-vazamento obrigatória, aplicada em todas as funções extraídas por D1. Outer `asyncio.wait_for` reduz de 10s para 8s.
- **Razao:** O usuário explicitamente requer maior qualidade de segurança para evitar vazamento. Inspeção do código real revelou 5 pontos de vazamento ativos: user_id raw em INFO (linha 192), str(last_err) de exceções jose que podem conter claims (linhas 188/199/280), user_id raw em WARNING (linha 276), e email raw em require_role WARNING (linha 355).
- **Implica:** Regras de logging que o spec-builder DEVE enforçar em todas as funções extraídas: (1) Identificadores de usuário: nunca logar raw — usar `uid_ref = user_id[:8] + "…"` para correlação; (2) Exceções auth: logar apenas `type(e).__name__`, nunca `str(e)` em WARNING/ERROR — exceções jose podem conter payload claims; (3) Token JWT: nunca aparece em log em nenhum nível; (4) Email: nunca em WARNING/ERROR — redactar para `email[:3] + "…@…"` se necessário; (5) Campos `extra` de log estruturado: somente `phase`, `error_type`, `duration_ms` — sem valores sensíveis. O `require_role` (linha 354-356) também deve ter o email redactado.
- **Timestamp:** 15:14

