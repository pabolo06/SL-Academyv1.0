# Architecture Candidates: SL Academy Platform (Oslo)
**Data:** 2026-05-13
**Run:** 20260513_112413-d718b3
**Source:** ArchitectureMap-20260513_112413-d718b3.md

---

## Candidato 1 — Auth Middleware: validação de token embutida sem seam testável

- **Files:**
  - `backend/middleware/auth.py`
  - `backend/core/database.py` (`get_db`)
  - `backend/utils/session.py`

- **Problema:** `SessionValidationMiddleware._get_session_from_bearer()` tem ~200 linhas de implementação embutidas diretamente no corpo do middleware — detecção de algoritmo JWT via decode manual de Base64, três tentativas de decode com `python-jose` (audience variante, sem-aud, sem-exp), fallback HTTP para o endpoint remoto Supabase `auth/v1/user`, lookup de profile no DB e cache no Redis. Tudo isso é **implementation** escondida dentro de um `dispatch()` que deveria ser apenas roteamento de requisições. O resultado é um module **shallow**: a interface de middleware é simples (recebe Request, passa adiante), mas a implementação está inflada com lógica de domínio de autenticação. Além disso, `get_db()` em `database.py` reimplementa independentemente a mesma estratégia de identificação de usuário (Bearer → cookie → service-role), criando dois lugares que traduzem tokens em identidades, sem contrato compartilhado. Não existe seam testável: testar a validação de token exige subir a stack FastAPI inteira.

- **Solucao:** Extrair a lógica de validação de token para um module `TokenValidator` (ou `BearerTokenResolver`) com interface clara: recebe um token string, devolve um dict de sessão ou None. O middleware fica responsável apenas por: identificar a origem da sessão (cookie ou Bearer), delegar ao validador, e injetar em `request.state`. O `get_db()` passa a consumir `request.state.session` injetado pelo middleware, eliminando o segundo ponto de resolução de identidade.

- **Beneficios (locality/leverage/testes):**
  - **Locality:** toda a lógica de "como um token vira uma sessão" concentrada em um único module; o bug de fallback JWT afeta apenas esse module.
  - **Leverage:** `TokenValidator` pode ser reutilizado por `get_db()`, por testes de integração e por futuras estratégias (ex: API key, MTLS) via adapter no mesmo seam.
  - **Testes:** `TokenValidator` pode ser testado diretamente com tokens sintéticos, sem precisar de request HTTP. O middleware fica testável com um mock de `TokenValidator`.

- **Payoff:** high
- **Risco:** low
- **Por que agora:** O middleware de auth é o caminho crítico de 100% das requisições protegidas. Nenhum sprint ativo está modificando este arquivo. Extração é cirúrgica — não toca em routes, services ou modelo de dados.

---

## Candidato 2 — Rostering + Shift Swap: dois modules paralelos com scoring duplicado

- **Files:**
  - `backend/api/routes/rostering.py` (302 linhas)
  - `backend/api/routes/shift_swap.py` (897 linhas)
  - `backend/services/rostering_service.py`
  - `backend/services/shift_swap_service.py`

- **Problema:** Existem dois módulos distintos que implementam o mesmo domínio de troca de plantão. `rostering.py` expõe `POST /api/rostering/swaps`, `GET /api/rostering/swaps`, `PATCH /api/rostering/swaps/{id}/approve` e `PATCH /api/rostering/swaps/{id}/reject`. `shift_swap.py` expõe `POST /api/shift-swap/request`, `GET /api/shift-swap/my-requests`, `GET /api/shift-swap/pending`, `POST /api/shift-swap/approve/{id}`, `POST /api/shift-swap/reject/{id}`, entre outros. Ambas as rotas escrevem e lêem a tabela `shift_swap_requests`. Pior: a lógica de "médico tem privilégio de auto-aprovação" está duplicada e **divergente**: `rostering.py::_compute_has_priority()` (score > threshold OU 100% completion) e `shift_swap_service.py::check_elite_status()` (avg_score >= 70 E completion_pct >= 80%) resolvem o mesmo problema com critérios e queries diferentes. O **deletion test** confirma: deletar `rostering.py` revelaria que `shift_swap.py` não cobre `get_doctor_schedule` e `get_available_doctors`, mas ambas cobrem swap CRUD — a duplicação é real.

- **Solucao:** Definir com clareza qual module é o "dono" do domínio de troca. Concentrar toda a lógica de validação, auto-aprovação e estado de swap em `shift_swap_service.py`, exposta por um único conjunto de rotas. O seam de "privilégio de auto-aprovação" deve ter uma única função canônica com critérios documentados. `rostering.py` passa a ser responsável apenas por schedule/disponibilidade, delegando swap ao serviço canônico.

- **Beneficios (locality/leverage/testes):**
  - **Locality:** bug em critério de auto-aprovação é corrigido em um único lugar.
  - **Leverage:** regras trabalhistas (11h, carga semanal, conflito) são aplicadas de forma uniforme independente da rota de entrada.
  - **Testes:** um único conjunto de testes de integração cobre o fluxo de swap completo.

- **Payoff:** high
- **Risco:** medium
- **Por que agora:** O spec `SPEC_SPRINT_ROSTERING_REFACTOR.md` indica refatoração ativa — aproveitar o momento para eliminar a bifurcação antes que mais código seja construído sobre a duplicação. Risco médio porque o sprint em andamento pode gerar conflitos de merge.

---

## Candidato 3 — CDSS: cache in-memory não multi-worker e responsabilidades mistas

- **Files:**
  - `backend/services/cdss_service.py` (408 linhas)
  - `backend/tasks/` (task `embed_single_lesson`)
  - Migração SQL `011` (funções pgvector: `match_lessons`)

- **Problema:** `CDSSService` acumula três responsabilidades distintas no mesmo module: (a) geração de embeddings via OpenAI (`embed_lesson`, `embed_all_lessons`, `_embed_text`); (b) busca semântica via pgvector RPC (`match_lessons`); (c) geração de resposta LLM via Groq (`_generate_answer`). O cache in-memory `_answer_cache: dict` é um global de processo — invisível para outros workers Celery e para outras instâncias Railway. Em deploy com múltiplas instâncias (horizontal scaling) ou com o Celery worker separado, cada processo mantém seu próprio cache divergente. Uma mudança no schema de embeddings (dimensão do vetor, modelo OpenAI) ou na assinatura da RPC `match_lessons` quebra o RAG silenciosamente, sem erro explícito — o module retorna `sources_found: 0` sem log de erro de schema.

- **Solucao:** Separar as três responsabilidades em sub-modules com interfaces claras: `EmbeddingService` (OpenAI → vetor), `ProtocolRetriever` (vetor → lessons por pgvector), `ClinicalAnswerGenerator` (question + context → resposta Groq). O cache migra para Redis (já disponível na infra) com TTL configurável, tornando-o compartilhado entre workers. A assinatura da RPC `match_lessons` deve ter um wrapper que falha explicitamente (não silenciosamente) em caso de schema mismatch.

- **Beneficios (locality/leverage/testes):**
  - **Locality:** bug de cache afeta apenas o sub-module de cache; mudança de modelo de embedding afeta apenas `EmbeddingService`.
  - **Leverage:** `ProtocolRetriever` pode ser reutilizado por outros features (ex: watcher comparando guidelines externas com protocolos internos).
  - **Testes:** cada sub-module testável com mocks de OpenAI/Groq/DB sem subir a stack completa.

- **Payoff:** medium
- **Risco:** low
- **Por que agora:** O cache in-memory é um bug latente de corretude em produção (respostas diferentes para a mesma pergunta dependendo de qual instância atende). Separação de responsabilidades é refatoração interna sem mudança de interface HTTP.

---

## Candidato 4 — Frontend: dois clientes HTTP paralelos com divergência silenciosa

- **Files:**
  - `frontend/lib/api_legacy.ts`
  - `frontend/lib/api/client.ts`
  - `frontend/lib/fetch.ts`

- **Problema:** Existem três implementações de cliente HTTP no frontend. `fetch.ts` tem `apiFetch<T>()` sem autenticação. `api_legacy.ts` tem `fetchApi<T>()` com cache de token, deduplicação de requisições concorrentes e tratamento de erros. `lib/api/client.ts` tem a mesma `fetchApi<T>()` com lógica idêntica mas com parsing de erros do FastAPI mais completo (suporta `error.detail.message + detail.errors`). Os módulos novos de API (`shift_swap.ts`, `tracks.ts`, `doubt.ts`, etc.) importam de `client.ts`; componentes mais antigos ainda usam `api_legacy.ts`. A duplicação não é inerte: a divergência no tratamento de erros entre os dois `fetchApi` faz com que erros FastAPI com `detail` estruturado apareçam como "Request failed" em componentes que usam `api_legacy.ts`, enquanto aparecem corretamente em componentes migrados.

- **Solucao:** Consolidar em um único module de cliente HTTP (`lib/api/client.ts` como canônico), migrando os chamadores de `api_legacy.ts` para o module consolidado. Após a migração completa, `api_legacy.ts` pode ser deletado. `fetch.ts` permanece como primitiva sem-auth para casos específicos (ex: chamadas a CDNs externos).

- **Beneficios (locality/leverage/testes):**
  - **Locality:** comportamento de erro consistente em todos os componentes; correção única em caso de mudança de contrato FastAPI.
  - **Leverage:** o cache de token e a deduplicação de requisições beneficiam toda a aplicação a partir de um único ponto.
  - **Testes:** um único mock de `fetchApi` cobre todos os componentes.

- **Payoff:** medium
- **Risco:** low
- **Por que agora:** A divergência de tratamento de erros já causa bugs silenciosos em componentes legados. É uma migração incremental de baixo risco, sem mudanças de backend.

---

## Candidato 5 — Rate Limiter: storage in-memory não multi-process

- **Files:**
  - `backend/utils/rate_limiter.py`
  - `backend/main.py` (ponto de uso)

- **Problema:** `RateLimiter` usa `defaultdict` + `asyncio.Lock()` — storage local de processo. O backend Railway pode ter múltiplas instâncias (e tem pelo menos dois processos: API server e Celery worker). O lock asyncio não atravessa processos. Um atacante que distribui requisições entre N instâncias contorna o limite por um fator de N. O seam de "onde armazenar os contadores de rate limit" não existe como interface: a implementação Redis está hardcoded como inexistente. A classe `RateLimiter` tem lógica de sliding window correta e cleanup, mas o storage é o ponto frágil — trocar para Redis exigiria reescrever a classe inteira.

- **Solucao:** Introduzir o seam de storage explicitamente: um protocolo `RateLimitStorage` com operações `increment(key, window_seconds) → count` e `cleanup()`. Implementar `InMemoryStorage` (atual, para dev/teste) e `RedisStorage` (para produção). `RateLimiter` recebe o storage via injeção. A seleção da implementação acontece em `core/config.py` baseada na presença de `REDIS_URL`.

- **Beneficios (locality/leverage/testes):**
  - **Locality:** lógica de sliding window separada da lógica de persistência.
  - **Leverage:** `RedisStorage` pode ser compartilhado com outros features que precisam de contadores distribuídos (ex: anti-abuse no CDSS).
  - **Testes:** `InMemoryStorage` em testes, sem dependência de Redis.

- **Payoff:** medium
- **Risco:** low
- **Por que agora:** Redis já está disponível na infra (usado por Celery). O risco de segurança é real em ambiente multi-instância, mas a janela de exploração depende do volume de tráfego atual.

---

## Ranking payoff/risco

| #  | Titulo                                               | Payoff | Risco  |
|----|------------------------------------------------------|--------|--------|
| C1 | Auth Middleware: token validation sem seam testável  | high   | low    |
| C2 | Rostering + Shift Swap: modules paralelos duplicados | high   | medium |
| C3 | CDSS: cache in-memory + responsabilidades mistas     | medium | low    |
| C4 | Frontend: dois clientes HTTP paralelos               | medium | low    |
| C5 | Rate Limiter: storage in-memory não multi-process    | medium | low    |

---

## Recomendacao

**Candidato 1 — Auth Middleware: validação de token sem seam testável.**

Este module é o caminho crítico de 100% das requisições protegidas da plataforma: qualquer bug aqui afeta todos os usuários simultaneamente. A implementação atual é shallow — ~200 linhas de lógica de resolução de token embutidas diretamente no `dispatch()` do middleware, sem nenhuma interface testável. Extrair `_get_session_from_bearer` para um `TokenValidator` com interface explícita cria o primeiro seam real de autenticação: testável de forma isolada, substituível por adapter em testes e extensível para futuras estratégias de credencial. O risco é baixo porque a mudança é puramente interna ao middleware, sem tocar em routes, services ou schema de banco.
