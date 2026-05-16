# Architecture Candidates: SL Academy Platform (Oslo)
**Data:** 2026-05-14
**Run:** 20260514_214658-be3c15
**Source:** ArchitectureMap-20260514_214658-be3c15.md

---

## Candidato 1 — `shift_swap` routes: State Machine Implícita no Router

- **Files:**
  - `backend/api/routes/shift_swap.py` (897 linhas)
  - `backend/services/shift_swap_service.py` (434 linhas)

- **Problema:**
  As transições dos 6 estados do workflow (PENDING_MANAGER → APPROVED_AUTO / APPROVED_MANUAL / REJECTED / CANCELLED) estão distribuídas em 4+ handlers de rota independentes. A função `validate_swap_constraints` é chamada **duas vezes** com semânticas de bloqueio diferentes por contexto: na criação, `SLOT_NOT_FOUND` é bloqueante; na aprovação (linhas 468-493 do route), é não-bloqueante — diferença documentada apenas em comentários inline, não em código. O caminho de Elite auto-approval (linhas 115-175 do create handler) embute lógica de transição de estado diretamente no handler, misturando decisão de estado, persistência e auditoria em ~60 linhas contínuas. Não existe autoridade central para responder "de qual estado X pode-se ir para Y?". **Deletion test:** deletar ambos os módulos faz o workflow de troca de plantão reaparecer distribuído nos callers — papel real confirmado.

- **Solução:**
  Centralizar as transições num módulo de state machine (ex: `ShiftSwapStateMachine`) que encapsula: quais estados existem, quais transições são válidas por estado, e quais regras bloqueiam cada transição. Os route handlers viram thin dispatchers que recebem o comando e delegam à máquina de estados. A distinção "SLOT_NOT_FOUND bloqueia vs não bloqueia" passa a ser um parâmetro explícito de contexto, não um comentário.

- **Benefícios (locality/leverage/testes):**
  - **Locality:** toda regra de transição vive num único arquivo; bugs de estado não se escalam para os handlers.
  - **Leverage:** handlers de rota ficam com < 50 linhas cada (hoje ~200 linhas cada); a máquina de estados pode ser chamada também por tarefas Celery.
  - **Testes:** state machine testável sem HTTP, sem banco — o arquivo de testes existente (79 KB) passa a testar lógica pura.

- **Payoff:** high
- **Risco:** medium
- **Por que agora:** O módulo já tem 897 linhas na rota e o teste de integração tem 79 KB. Qualquer nova transição de estado (ex: PENDING_PEER, que o comentário do Sprint 1 menciona) vai aumentar a dispersão. O custo de extrair a state machine cresce exponencialmente com cada novo estado adicionado.

---

## Candidato 2 — `middleware/auth.py`: `_validate_sync` Monolítica

- **Files:**
  - `backend/middleware/auth.py` (366 linhas)

- **Problema:**
  A função `_validate_sync` (~180 linhas, linhas 127–306) mistura 4 responsabilidades distintas sem separação:
  1. Detecção de algoritmo JWT via decode base64 do header (linhas 144–153).
  2. Decode local multi-tentativa com 3 conjuntos de opções distintos (`audience`, `verify_aud`, `verify_exp=False`). O loop silencia erros reais de expiração — se a tentativa 1 falha por token expirado, a tentativa 3 re-decodifica com `verify_exp=False`, mascarando o erro.
  3. Fallback remoto via `urllib.request` direto (sem `httpx`, sem pool de conexão).
  4. Redis cache read/write + profile lookup no banco — a função cria um novo `redis.from_url()` inline a cada chamada Bearer, sem reuso do pool compartilhado de `core/`.

  Toda a função roda dentro de `asyncio.wait_for(run_in_executor(...), timeout=10.0)` com um único timeout global — impossível aplicar timeouts diferenciados por fase (JWT local = 0 ms de rede; remoto Supabase = 5 s; DB = 2 s). Nenhum caminho individual é testável sem um setup de integração completo. **Deletion test:** deletar `_get_session_from_bearer` elimina toda autenticação Bearer JWT — papel real confirmado.

- **Solução:**
  Decompor `_validate_sync` em 3 funções menores com responsabilidade única: `_decode_jwt_local(token, secret)`, `_fetch_remote_user(token, anon_key, url)`, `_resolve_profile(user_id, token, redis_client, db)`. Cada função recebe dependências explicitamente (inclusive o redis client, que passa a vir do pool de `core/`). A função orquestradora (`_validate_sync` ou equivalente) fica com ~30 linhas de fluxo de controle.

- **Benefícios (locality/leverage/testes):**
  - **Locality:** um bug de decode JWT fica isolado em `_decode_jwt_local`; um bug de cache Redis fica em `_resolve_profile`.
  - **Leverage:** timeouts diferenciados por fase; Redis client compartilhado elimina leak de conexões.
  - **Testes:** cada função testável com mocks simples, sem precisar subir o middleware inteiro.

- **Payoff:** high
- **Risco:** low
- **Por que agora:** Esta função executa em **todo request autenticado** da plataforma. A criação inline de `redis.from_url()` já é um bug operacional em produção (novas conexões Redis a cada request Bearer, sem fechamento garantido). O risco de refatoração é baixo porque a interface externa (Bearer header → session dict) permanece idêntica.

---

## Candidato 3 — `cdss_service.py`: Cache TTL Process-Local em Ambiente Multi-Worker

- **Files:**
  - `backend/services/cdss_service.py`

- **Problema:**
  `_answer_cache: dict[str, tuple[float, dict]] = {}` é um dict Python em memória de processo. Em produção (Railway), a API e o Celery worker rodam como processos separados; múltiplas réplicas da API têm caches completamente independentes. Uma resposta gerada na réplica A é cache miss na réplica B — cada réplica paga o custo completo de OpenAI + Groq + pgvector.

  Adicionalmente, o decorator `@retry(retry_if_exception_type(Exception))` em `_embed_text` e `_generate_answer` captura **todas** as exceções sem distinção — incluindo erros não-retentáveis como 401 (quota esgotada), 400 (input inválido), ou `RateLimitError`. Nesses casos, os 3 retries com backoff exponencial apenas atrasam o erro sem chance de recuperação.

  **Deletion test:** deletar `_answer_cache` faz cada request CDSS pagar custo completo de OpenAI+Groq — papel real confirmado.

- **Solução:**
  Substituir o dict local por Redis TTL cache usando `settings.redis_url` (já disponível em `core/config`). A chave `f"{hospital_id}:{question_lower}"` já está definida — só muda o backend de armazenamento. Separar as categorias de exceção no `@retry`: retentáveis são erros de rede/timeout; não-retentáveis são erros HTTP 4xx do provider.

- **Benefícios (locality/leverage/testes):**
  - **Locality:** cache concentrado no Redis, não disperso por processo; invalidação trivial.
  - **Leverage:** workers e réplicas compartilham cache; hit rate real em produção multi-worker.
  - **Testes:** cache testável independentemente do `CDSSService`; possível injetar redis mockado.

- **Payoff:** medium
- **Risco:** low
- **Por que agora:** Redis já está configurado e em uso (middleware, rate limiter). A mudança é aditiva — se o Redis estiver indisponível, o serviço pode degradar graciosamente para sem cache, mantendo o comportamento atual.

---

## Candidato 4 — `KanbanBoard.tsx`: 1019 Linhas com 5 Responsabilidades Misturadas

- **Files:**
  - `frontend/components/KanbanBoard.tsx` (1019 linhas)

- **Problema:**
  1019 linhas que implementam 5 concerns distintos sem separação física:
  1. **DnD engine:** `DoctorPill` e `SlotCard` (sub-componentes definidos inline via `memo()` nas linhas 50–107).
  2. **Grid de escala semanal** com navegação de semana e renderização de células.
  3. **Mobile bottom-sheet** de atribuição por toque (linhas 910–1019) — um componente de UI completamente separado do DnD desktop.
  4. **ShiftModal** para CRUD de turnos customizados.
  5. **Persistência** via `scheduleApi` calls distribuídas pelo componente.

  O padrão `slotsRef` (useRef) + `slots` (useState) coexiste para evitar stale closures no DnD — quem mantém o componente precisa entender por que os dois existem simultaneamente sem cometários suficientes. Nenhum sub-componente (`DoctorPill`, `SlotCard`, mobile bottom-sheet) é testável sem montar o `KanbanBoard` inteiro.

  **Deletion test:** deletar `KanbanBoard.tsx` faz o schedule builder desaparecer — papel real confirmado.

- **Solução:**
  Extrair `DoctorPill`, `SlotCard`, `ShiftModal`, e `MobileAssignmentDrawer` para arquivos separados em `frontend/components/schedule/`. O `KanbanBoard` vira um coordinator com ~250–300 linhas que gerencia apenas o estado top-level e coordena os sub-componentes.

- **Benefícios (locality/leverage/testes):**
  - **Locality:** bugs de mobile bottom-sheet isolados em `MobileAssignmentDrawer`; bugs de DnD em `SlotCard`.
  - **Leverage:** `DoctorPill` e `SlotCard` reutilizáveis em outras views de escala (ex: read-only schedule view).
  - **Testes:** cada sub-componente testável com props simples sem montar o KanbanBoard completo.

- **Payoff:** medium
- **Risco:** low
- **Por que agora:** O componente está no limite de manutenibilidade prática. Qualquer feature nova (ex: drag entre semanas, view mensal) vai exigir entender todos os 1019 linhas antes de fazer a primeira mudança.

---

## Ranking payoff/risco

| # | Título | Payoff | Risco |
|---|--------|--------|-------|
| C2 | `_validate_sync` Monolítica | high | low |
| C1 | `shift_swap` State Machine Implícita | high | medium |
| C3 | CDSS Cache TTL Process-Local | medium | low |
| C4 | `KanbanBoard.tsx` 5 Responsabilidades | medium | low |

---

## Recomendacao

**Candidato C2 — `middleware/auth.py`: decomposição de `_validate_sync`.**

É o maior payoff por unidade de risco: executa em todo request autenticado da plataforma, é security-critical, e a criação inline de `redis.from_url()` já constitui um bug operacional ativo (novas conexões Redis sem pool a cada request Bearer). O risco é baixo porque a interface externa — Bearer header → session dict injetado em `request.state` — permanece idêntica; apenas a estrutura interna é reorganizada em funções com responsabilidade única.
