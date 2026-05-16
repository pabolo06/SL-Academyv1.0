# ENRICHER SUGGESTIONS — Decomposição de `_validate_sync` (Candidato C2)
> Run: 20260514_214658-be3c15 | Gerado: 2026-05-15
> Arquivo de memória persistente do SPEC Enricher. Consultar no início de CADA turno.

---

## Status dos itens
- [PENDENTE] — aguardando resposta do usuário
- [APROVADO] — usuário aprovou, aguardando aplicação na SPEC
- [APLICADO] — alteração feita na SPEC
- [REJEITADO] — usuário decidiu não incluir

---

## Grupo 1 — `get_sync_redis_client()` (Seção 5.5)

- **E1** [APLICADO] [GET_SYNC_REDIS_CLIENT] Política de reset do circuit-breaker — A SPEC define que, quando `ping()` falhar, `_sync_redis_disabled = True` e a função retorna `None` nas chamadas seguintes. Mas nunca reseta para `False`. Se o Redis tiver uma falha transiente no startup (ex: Railway ainda subindo), o sync client fica desabilitado pelo lifetime inteiro do processo — todos os requests Bearer operam sem cache até um restart manual.
  Opcoes: a) Reset automático via tentativa periódica (ex: tentar re-init após 60s com `time.monotonic()`). b) Sem reset — igual ao comportamento do circuit-breaker async existente em `core/cache.py`; operador faz restart se necessário. c) Reset só quando `_sync_redis_client` for explicitamente reinicializado via função de admin/health.
  Sugestao: opção b) — consistência com o padrão async já existente; restart do processo é o mecanismo de recuperação no Railway. Mas precisa ser declarado explicitamente na Seção 5.5 para que o dev não invente comportamento de reset.

- **E2** [APLICADO] [GET_SYNC_REDIS_CLIENT] Thread safety do lazy init — `get_sync_redis_client()` usa variáveis globais (`_sync_redis_client`, `_sync_redis_disabled`) e roda em threads do `run_in_executor`. Duas threads concorrentes podem passar simultaneamente pelo check `if _sync_redis_client is None` e tentar inicializar o pool duas vezes. O resultado pode ser dois `ConnectionPool` distintos criados — uma das referências é descartada, sem consequência funcional, mas com overhead de recursos até o GC.
  Opcoes: a) Adicionar `threading.Lock` ao redor do bloco de inicialização (double-checked locking pattern). b) Aceitar como race condition benigna — o pool sobrescrito é desalocado pelo GC; Redis connection pools são baratos de criar; sem risco de corrupção de estado. c) Usar `functools.lru_cache(maxsize=1)` na função como mecanismo de init único thread-safe.
  Sugestao: opção b) — a "dupla inicialização" é benigna e não causa vazamento nem inconsistência. Documentar na Seção 5.5 como comportamento aceito explicitamente evita que um dev futuro "corrija" o que não está quebrado.

---

## Grupo 2 — `_fetch_remote_user` (Seção 5.2)

- **E3** [APLICADO] [FETCH_REMOTE_USER] Medição de `duration_ms` — A Seção 5.2 especifica que o log de sucesso deve incluir `"duration_ms": ...`, mas não define como medir. Opções incluem `time.perf_counter()` (alta resolução, relativo ao processo), `time.time()` (wall clock, menor resolução) ou `time.monotonic()`. Também não especifica se mede apenas o `http_client.get()` ou inclui construção de headers.
  Opcoes: a) Usar `time.perf_counter()` envolvendo apenas a chamada `http_client.get(...)`: `t0 = time.perf_counter(); response = http_client.get(...); duration_ms = round((time.perf_counter() - t0) * 1000)`. b) Usar `time.monotonic()` com a mesma abordagem. c) Deixar ao critério do dev — qualquer métrica de tempo é suficiente para fins de logging.
  Sugestao: opção a) — `time.perf_counter()` é o padrão recomendado para microbenchmarks em Python; especificar na Seção 5.2 garante uniformidade.

---

## Grupo 3 — `_resolve_profile` (Seção 5.3)

- **E4** [APLICADO] [RESOLVE_PROFILE] Formato e timezone de `now` — O retorno de `_resolve_profile` inclui `"created_at": now` e `"last_activity": now`. A SPEC não especifica o tipo de `now`: `datetime.datetime`? String ISO 8601? UTC ou local? O código atual no middleware provavelmente usa uma convenção, mas a SPEC não a documenta. Os call sites (`core/database.py:get_db()`, `utils/rate_limiter.py`) podem depender de um formato específico.
  Opcoes: a) `now = datetime.datetime.utcnow().isoformat()` — string ISO 8601 UTC sem timezone. b) `now = datetime.datetime.now(datetime.timezone.utc).isoformat()` — string ISO 8601 com offset `+00:00`. c) `now = datetime.datetime.utcnow()` — objeto `datetime` (não serializado), igual ao comportamento atual se os call sites esperam objeto.
  Sugestao: verificar o código atual antes de decidir. O valor deve ser idêntico ao formato que `request.state.session` já retorna hoje para os 17 routers — qualquer mudança de formato quebra os callers.

- **E5** [APLICADO] [RESOLVE_PROFILE] Cache stale por mudança de role/hospital — O TTL de 900s significa que, se um gestor promove ou transfere um médico no banco de dados, o médico continua operando com role/hospital antigo por até 15 minutos (para requests Bearer). Esse gap não está registrado em nenhum Risco (R1–R6) nem em Open Questions (OQ1–OQ4) da SPEC atual.
  Opcoes: a) Adicionar como R7 em Riscos: "Role/hospital stale por 900s em sessões Bearer — se gestor altera perfil no DB, a mudança só se reflete após TTL expirar ou restart do serviço. Mitigação futura: endpoint de invalidação explícita `POST /api/admin/invalidate-profile/{user_id}`." b) Adicionar como OQ5 — a política de invalidação é questão de produto. c) Reduzir TTL para 300s como compromisso.
  Sugestao: opção a) — registrar em Riscos sem bloquear o PR. A existência do cache já introduz esse risco; a SPEC deve documentar.

---

## Grupo 4 — Testes (Seção 6.4)

- **E6** [APLICADO] [TESTS] T04 — `get_sync_redis_client()` não está mockado — T04 testa o orquestrador `_validate_sync` para RS256 diretamente, mas o orquestrador chama `get_sync_redis_client()` (Seção 5.4, linha 5). Sem patch dessa função, T04 tentará conectar ao Redis real de teste, podendo falhar ou gerar conexão desnecessária.
  Opcoes: a) Adicionar ao mock necessário de T04: `patch("middleware.auth.get_sync_redis_client", return_value=None)`. b) Adicionar mock de `_resolve_profile` inteiramente (já que T04 testa apenas que `_decode_jwt_local` não é chamado para RS256 — o flow retorna antes de chegar no Redis). c) Aceitar que T04 pode conectar ao Redis se disponível, sem afetar o assert principal.
  Sugestao: opção a) — mocks explícitos são mais robustos; T04 deve ser 100% isolado de infraestrutura externa.

- **E7** [APLICADO] [TESTS] `conftest.py` — imports não listados — A Seção 6.3 mostra o código das fixtures mas não inclui o bloco de imports. As fixtures usam `patch` (de `unittest.mock`), `MagicMock` (idem), `pytest` e `TestClient` (de `fastapi.testclient`). Um dev implementando do zero precisaria inferir todos os imports.
  Opcoes: a) Adicionar bloco de imports explícito no início do trecho de código da Seção 6.3. b) Remeter ao padrão do projeto — "use os mesmos imports dos arquivos de teste existentes". c) Aceitar como conhecimento implícito de pytest/unittest.
  Sugestao: opção a) — a SPEC deve ser auto-suficiente para implementação sem consultar outros arquivos.

---

## Grupo 5 — `_decode_jwt_local` e imports (Seção 5.1 + M1)

- **E8** [APLICADO] [IMPORTS] `import base64` ainda necessário após refatoração? — M1 move todos os imports inline para o topo do módulo, incluindo `import base64`. A Seção 5.1 não menciona base64 em `_decode_jwt_local`. A Seção 5.5 também não usa base64. Se base64 era usado apenas dentro da closure para decodificar o header JWT e isso agora é feito pelo "mantém as ~7 linhas atuais" de detecção de algoritmo no orquestrador, precisa ser explicitado. Um dev pode tanto manter base64 desnecessariamente quanto removê-lo e quebrar algo.
  Opcoes: a) Manter `import base64` no topo — a detecção do algoritmo JWT no orquestrador ainda decodifica o header JWT em base64 ("mantém as ~7 linhas atuais" da Seção 5.4), portanto o import permanece necessário. b) Confirmar que `import base64` foi usado apenas para decodificar o header JWT e que essas linhas são preservadas no orquestrador — documentar explicitamente na Seção 5.4 que o orquestrador mantém `base64.b64decode(header_part)`. c) Remover `import base64` e confirmar que nenhum código restante o usa.
  Sugestao: opção a) + b) — base64 provavelmente ainda é necessário para a detecção de algoritmo. A Seção 5.4 deve listar explicitamente o que "mantém as ~7 linhas atuais" contém, para que M1 (mover imports) não remova algo necessário.

---

## Grupo 6 — Contrato de exceções das funções extraídas (Seção 5.1–5.3)

- **E9** [APLICADO] [CONTRATO] Exceções propagadas vs. capturadas — O orquestrador `_validate_sync` (Seção 5.4) não tem try/except próprio. A SPEC especifica que cada função extraída captura suas exceções internamente e retorna `None` em caso de falha. Mas isso é implícito — nenhuma seção afirma explicitamente "estas funções NUNCA propagam exceções". Se um dev implementar `_fetch_remote_user` e não envolver `http_client.get()` em try/except, uma exceção de rede propagará para o `run_in_executor`, que a re-levanta no loop async, causando um 500 inesperado.
  Opcoes: a) Adicionar afirmação explícita em cada Seção 5.1, 5.2 e 5.3: "Contrato: esta função captura todas as exceções internamente e NUNCA propaga — retorna None em qualquer falha não-None." b) Adicionar try/except genérico no próprio orquestrador (Seção 5.4) como safety net. c) Aceitar implicitamente — as seções de logging já implicam captura de exceções.
  Sugestao: opção a) — o contrato explícito é necessário para que testes de T01–T12 possam assumir esse comportamento. Um único `except Exception: return None` de fallback em cada função é um safety net que não custa nada e evita o 500.

---

## Resumo de status

| ID | Grupo | Descrição curta | Status |
|----|-------|-----------------|--------|
| E1 | get_sync_redis_client | Circuit-breaker reset policy | APLICADO |
| E2 | get_sync_redis_client | Thread safety do lazy init | APLICADO |
| E3 | _fetch_remote_user | Medição de duration_ms | APLICADO |
| E4 | _resolve_profile | Formato/timezone de `now` | APLICADO |
| E5 | _resolve_profile | Cache stale por role/hospital change | APLICADO |
| E6 | Tests | T04 sem mock de get_sync_redis_client | APLICADO |
| E7 | Tests | conftest.py sem imports | APLICADO |
| E8 | Imports | base64 ainda necessário? | APLICADO |
| E9 | Contrato | Exceções propagadas vs. capturadas | APLICADO |
