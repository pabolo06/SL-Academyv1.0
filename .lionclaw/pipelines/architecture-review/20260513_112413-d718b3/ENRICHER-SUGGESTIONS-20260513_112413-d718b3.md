# ENRICHER SUGGESTIONS — Auth Middleware Refactor: IdentityResolver Unificado
> Run: 20260513_112413-d718b3 | Gerado: 2026-05-13
> Arquivo de memória persistente do SPEC Enricher. Consultar no início de CADA turno.

---

## Status dos itens
- [PENDENTE] — aguardando resposta do usuário
- [APROVADO] — usuário aprovou, aguardando aplicação na SPEC
- [APLICADO] — alteração feita na SPEC
- [REJEITADO] — usuário decidiu não incluir

---

## Grupo 1 — ProfileCache (Seção 5.1)

- **E1** [PENDENTE] [PROFILE CACHE] `RedisProfileCache.__init__` — O que acontece se `redis_url` for inválida ou o Redis estiver inacessível no momento do startup? O `ConnectionPool.from_url()` falha silenciosamente ou lança exceção e derruba a aplicação?
  Opcoes: a) Falha silenciosamente no `__init__` e toda operação subsequente retorna `None` (Redis parece "sempre down") b) Lança exceção no startup, impedindo o app de subir (fail-fast) c) Loga um warning e faz downgrade para `InMemoryProfileCache` automaticamente
  Sugestao: opção a) — consistente com o padrão de falha silenciosa já definido em `get/set/invalidate`; o startup não deve ser bloqueado por Redis.

- **E2** [PENDENTE] [PROFILE CACHE] `set()` sem validação de campos — O que acontece se `profile` recebido não tiver os campos `hospital_id` ou `role`? Atualmente o código faz `profile["hospital_id"]` e `profile["role"]` sem guard — lançaria `KeyError` silencioso em `try/except` no Redis, mas levantaria `KeyError` no `InMemoryProfileCache`.
  Opcoes: a) Adicionar guard explícito: se campos ausentes, logar erro e não armazenar b) Documentar como pré-condição: caller é responsável por garantir os campos c) Validar e retornar early sem armazenar, sem exceção
  Sugestao: opção a) — evita silêncio em falhas de contrato.

---

## Grupo 2 — IdentityResolver: _resolve_bearer (Seção 5.2)

- **E3** [PENDENTE] [IDENTITY RESOLVER] Algoritmo JWT RS256 — A SPEC menciona detecção de algoritmo JWT (decode base64 do header) com "skip local decode se não for HS256". O Supabase pode emitir JWTs RS256 em projetos com PKCE ou configurações avançadas. Qual é o caminho exato quando RS256 é detectado? Vai direto ao slow path? Ou retorna `None` imediatamente?
  Opcoes: a) RS256 → slow path remoto (`/auth/v1/user`) automático b) RS256 → retorna `None` imediatamente (token rejeitado, 401) c) RS256 → tenta decode com chave pública Supabase (JWKS endpoint)
  Sugestao: opção a) — mantém compatibilidade máxima e é consistente com o comportamento do código legado atual.

- **E4** [PENDENTE] [IDENTITY RESOLVER] Campo `email` na sessão Bearer — O session dict retornado por `_resolve_bearer` inclui `email`. De onde vem esse valor? O claim JWT do Supabase inclui `email` no payload? Ou é lido da tabela `profiles`? A tabela `profiles` inclui coluna `email` no SELECT especificado (`select("id, hospital_id, role")`)?
  Opcoes: a) `email` vem dos claims JWT (campo `email` no payload do token) b) `email` vem da tabela `profiles` — ajustar SELECT para incluir `email` c) `email` vem da resposta do slow path remoto `/auth/v1/user`
  Sugestao: opção a) primária + opção c) para slow path — elimina round-trip extra ao DB. Mas precisa ser declarado explicitamente.

- **E5** [PENDENTE] [IDENTITY RESOLVER] Erro no DB lookup de profile — Se a query `profiles` falhar (timeout, rede, RLS bloqueou), o que `_resolve_bearer` retorna? Não está especificado se propaga a exceção (→ 500 para o usuário) ou captura e retorna `None` (→ 401).
  Opcoes: a) Captura exceção, loga erro, retorna `None` → usuário recebe 401 b) Deixa exceção propagar → middleware captura no `except Exception` externo → usuário recebe 500 c) Captura, loga, tenta slow path remoto como último recurso
  Sugestao: opção a) — falha graceful; 401 é mais correto que 500 quando o problema é de resolução de identidade.

- **E6** [PENDENTE] [IDENTITY RESOLVER] Perfil com `deleted_at` não nulo — O SELECT já filtra `is_("deleted_at", "null")`, então a query retorna dados vazios. Mas o comportamento esperado deve ser explicitado: usuário deletado recebe 401 ou 403?
  Opcoes: a) `_resolve_bearer` retorna `None` → middleware retorna 401 "Not authenticated" b) Retorna `None` → middleware retorna 403 "Account deactivated" c) Manter 401 sem mensagem diferenciada (não revelar que conta existe)
  Sugestao: opção a/c) — 401 sem diferenciação, por segurança (não confirma existência da conta).

- **E7** [PENDENTE] [IDENTITY RESOLVER] Fast path JWT — 3 tentativas progressivamente relaxadas — A SPEC cita as 3 tentativas ("audience, sem-aud, sem-exp") mas não detalha o que cada uma relaxa exatamente. Um desenvolvedor implementando do zero precisaria inventar os parâmetros.
  Opcoes: a) Especificar os 3 calls exatos com `options={"verify_aud": ..., "verify_exp": ...}` b) Remeter ao código legado (`auth.py:162-184`) como referência canônica c) Documentar apenas que são 3 tentativas em ordem crescente de permissividade, deixar detalhes ao implementador
  Sugestao: opção a) — SPEC deve ser suficiente para implementar sem ler código legado.

---

## Grupo 3 — SessionValidationMiddleware dispatch (Seção 5.3)

- **E8** [PENDENTE] [MIDDLEWARE DISPATCH] Sliding window refresh — cookie vs Bearer — O dispatch tem lógica de sliding window que chama `session_manager.refresh_session(request, response)`. A SPEC diz "só se vier de cookie — sessões Bearer não têm cookie a renovar". Mas o session dict não tem campo `auth_method`. Como o dispatch discrimina? Se uma sessão Bearer tiver `last_activity` antiga, o refresh também seria acionado, resultando em chamada desnecessária (ou erro) a `session_manager.refresh_session`.
  Opcoes: a) Adicionar campo `auth_method: "bearer" | "cookie"` ao session dict retornado pelo IdentityResolver b) Verificar ausência de `access_token` como proxy: sessões cookie não têm (ou têm de forma diferente) c) Verificar se o request tem header `Authorization: Bearer` como proxy
  Sugestao: opção a) — campo explícito no session dict é mais robusto e serve também para logs/monitoramento.

- **E9** [PENDENTE] [MIDDLEWARE DISPATCH] Lista de rotas públicas — O método `_is_public_route()` é chamado no `dispatch()` mas não é (re)definido na SPEC. Um desenvolvedor lendo a SPEC não sabe quais rotas são públicas. Isso deve estar documentado para garantir que o PR não quebre nenhuma rota pública.
  Opcoes: a) Listar as rotas públicas explicitamente na SPEC (ex: `/health`, `/api/auth/login/*`, `/api/auth/register/*`) b) Remeter ao código atual como referência, indicando que `_is_public_route()` não muda c) Adicionar comentário no checklist de 6.3 para que o dev verifique a lista antes do PR
  Sugestao: opção b) + c) — o método é preservado do código atual, mas o checklist deve incluir validação explícita.

---

## Grupo 4 — get_db() (Seção 5.4)

- **E10** [PENDENTE] [GET_DB] `access_token` expirado na sessão — Se a sessão em `request.state.session` tiver um `access_token` expirado (ex: sessão cookie criada horas atrás), `client.postgrest.auth(expired_token)` fará a query, o PostgreSQL/PostgREST rejeitará com 401, e o route handler receberá um erro de DB. A SPEC não especifica se `get_db()` deve validar a expiração do token antes de passar ao PostgREST, ou deixar o erro chegar ao route handler.
  Opcoes: a) `get_db()` não valida expiração — route handler recebe erro PostgREST e trata b) `get_db()` checa expiração do JWT e cai para service-role se expirado (mas isso é o bug que estamos corrigindo) c) `get_db()` checa expiração e lança `HTTPException(401)` se expirado
  Sugestao: opção a) — separação de responsabilidades: validação de identidade é do IdentityResolver, não do get_db. Documentar comportamento esperado na docstring.

- **E11** [PENDENTE] [GET_DB] Rotas legítimas com service-role — A SPEC menciona "Fallback service-role: apenas para rotas de sistema (health, admin) que bypass o middleware". Quais são essas rotas? Sem lista explícita, devs podem confundir qual serviço usa service-role legitimamente vs. qual é bug.
  Opcoes: a) Listar as rotas de sistema na SPEC (ex: `/health`, `/api/admin/setup`, `/api/monitoring/*`) b) Adicionar log de warning sempre que o fallback service-role for acionado, facilitando detecção de abusos c) Ambos: lista + log de warning
  Sugestao: opção c) — o log de warning também endereça o trigger de rollback "qualquer log de service-role fallback em endpoints que deveriam ter RLS" (Seção 9).

---

## Grupo 5 — Tests (Seção 8)

- **E12** [PENDENTE] [TESTS] Log messages do smoke test — O smoke test (8.2) e AC14 validam strings de log específicas: `"Local JWT decode SUCCESS"` e `"Redis cache hit"`. Mas a Seção 5.2 (implementação do IdentityResolver) não especifica onde esses logs são emitidos. Um dev que implementar o IdentityResolver sem saber que essas strings são usadas em testes pode usar palavras diferentes.
  Opcoes: a) Adicionar as strings de log exatas nos checklists de 6.2 (criar identity.py) b) Definir uma seção de "Log messages canônicas" na SPEC c) Referenciar as strings nos comentários dos casos de teste em 8.1
  Sugestao: opção a) — checklists de 6.2 são o ponto de implementação, inserir lá garante que o dev as veja.

- **E13** [PENDENTE] [TESTS] Fixture de JWT sintético — Os casos de teste em 8.1 exigem Bearer tokens válidos ("token JWT sintético"). A SPEC não especifica como gerar esses tokens em testes: usar `python-jose.jwt.encode` com `JWT_SECRET_RESOLVED` de fixture? Ou fixtures de tokens pré-gerados como constantes?
  Opcoes: a) Especificar helper `make_test_token(user_id, email, exp=+3600)` usando `jose.jwt.encode` com secret de fixture b) Usar tokens pré-gerados como strings constantes nos testes (sem lógica de geração) c) Remeter ao padrão já usado em `test_session_sliding.py` se existir
  Sugestao: opção a) — helper reutilizável é mais manutenível e deixa intenção clara.

---

## Grupo 6 — Segurança e Riscos (Seção 10)

- **E14** [PENDENTE] [SEGURANÇA] Rate limiting no slow path — O slow path faz chamada remota a `/auth/v1/user` a cada request com token inválido (ou JWT secret ausente). Um atacante pode enviar muitos Bearers inválidos e esgotar a quota da Supabase Auth API ou criar latência para requests legítimos. A seção de Riscos não menciona isso.
  Opcoes: a) Adicionar ao quadro de Riscos: "slow path sem rate limiting → quota Supabase" com mitigação (ex: circuit breaker, contador por IP no Redis) b) Documentar como follow-up separado (OQ6) c) Ignorar: rate limiter existente em `backend/utils/rate_limiter.py` cobre isso a nível de app
  Sugestao: opção c) + documentar dependência explícita no rate limiter existente — mas verificar se o rate limiter cobre Bearer inválido especificamente.

- **E15** [PENDENTE] [SEGURANÇA] Cache stale por revogação de sessão Supabase — OQ2 cobre mudança de role/hospital e define `invalidate()` como remédio. Mas não cobre revogação explícita de sessão Supabase (ex: admin força logout, usuário troca senha, token comprometido revogado via Supabase dashboard). Nesse cenário, o Bearer continua válido no cache Redis por até 900s.
  Opcoes: a) Adicionar como OQ6: "Revogação de sessão Supabase não invalida cache — TTL de 900s é a janela de risco. Mitigação futura: webhook Supabase → invalidate()" b) Reduzir TTL padrão de 900s para valor menor (ex: 300s) c) Aceitar como risco conhecido dentro do TTL e documentar na Seção 10
  Sugestao: opção a) + c) — registrar em Open Questions e em Riscos sem bloquear o PR.

---
## Resumo de status

| ID | Feature | Status |
|----|---------|--------|
| E1 | ProfileCache startup failure | APROVADO → opção a) |
| E2 | ProfileCache set() sem validação | APROVADO → opção a) |
| E3 | JWT RS256 → slow path | APROVADO → opção a) |
| E4 | email source em Bearer session | APROVADO → opção a)+c) |
| E5 | DB lookup error handling | APROVADO → opção a) |
| E6 | Perfil deleted_at behavior | APROVADO → opção a/c) |
| E7 | Fast path JWT 3 tentativas detalhadas | APROVADO → opção a) |
| E8 | Sliding window cookie vs Bearer | APROVADO → opção a) |
| E9 | Lista rotas públicas | APROVADO → opção b) |
| E10 | access_token expirado em get_db | APROVADO → opção a) |
| E11 | Rotas legítimas service-role | APROVADO → opção c) lista+log |
| E12 | Log messages do smoke test | APROVADO → opção a) |
| E13 | Fixture JWT sintético | APROVADO → opção a) |
| E14 | Rate limiting slow path | APROVADO → opção a) |
| E15 | Cache stale por revogação | APROVADO → opção a)+c) |
