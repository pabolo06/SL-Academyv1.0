# Architecture Decisions: Oslo/20260513_112413-d718b3

## Context
- **Selected candidate:** C1
- **Source files:**
  - C:\Users\pablo\OneDrive\Documentos\Oslo\.lionclaw\pipelines\architecture-review\20260513_112413-d718b3\ArchitectureMap-20260513_112413-d718b3.md
  - C:\Users\pablo\OneDrive\Documentos\Oslo\.lionclaw\pipelines\architecture-review\20260513_112413-d718b3\ArchitectureCandidates-20260513_112413-d718b3.md
  - C:\Users\pablo\OneDrive\Documentos\Oslo\.lionclaw\pipelines\architecture-review\20260513_112413-d718b3\ArchitectureDiagnosis-20260513_112413-d718b3.md

---

## D1 - Seam primário: IdentityResolver unificado
- **Pergunta:** Qual é o seam primário a extrair do middleware de auth — TokenValidator estreito (apenas Bearer) ou IdentityResolver unificado (resolve qualquer origem de credencial para Session)?
- **Opcoes consideradas:** A) TokenValidator estreito — extrai só a closure _validate_sync para uma classe testável, mantendo cascatas independentes em middleware e get_db; B) IdentityResolver unificado — seam `resolve(request) → Session | None` consumido por middleware e get_db com cascata única e prioridade documentada.
- **Decisao:** Opção B — IdentityResolver unificado
- **Razao:** Aceita a recomendação. O bypass de RLS em requisições Bearer (get_db cai para service-role quando access_token não está na sessão Bearer) é um bug de segurança ativo em produção. Extrair apenas TokenValidator corrigiria testabilidade mas deixaria o bug vivo. O IdentityResolver tem custo de extração equivalente e elimina os dois problemas com um único seam.
- **Implica:** (1) middleware e get_db passam a consumir o mesmo IdentityResolver; (2) a cascata de prioridade (Bearer → cookie → service-role) deve ser definida uma única vez com ordem documentada; (3) próxima decisão: qual deve ser a prioridade canônica da cascata — Bearer-first (como get_db atual) ou cookie-first (como middleware atual).
- **Timestamp:** 11:30

## D2 - Cascata canônica do IdentityResolver: Bearer-first
- **Pergunta:** Qual deve ser a ordem canônica da cascata no IdentityResolver — Cookie-first (preserva comportamento do middleware atual) ou Bearer-first (preserva intenção documentada do get_db)?
- **Opcoes consideradas:** A) Cookie-first: Cookie → Bearer → service-role; B) Bearer-first: Bearer → Cookie → service-role.
- **Decisao:** Opção B — Bearer-first (Bearer → Cookie → service-role)
- **Razao:** Aceita a recomendação. O get_db() já documenta explicitamente a intenção ("direct API / mobile callers" usam Bearer). Credencial explícita vence sobre cookie automático de browser. Na prática clientes web enviam apenas cookie e clientes API enviam apenas Bearer — o overlap é raro, e quando ocorre Bearer deve ter prioridade por ser mais explícito.
- **Implica:** (1) o middleware atual inverte sua ordem interna ao adotar o IdentityResolver (era cookie-first, passa a Bearer-first); (2) comportamento de browsers que enviem ambos muda — Bearer passa a ganhar; (3) a cascata completa (Bearer → Cookie → service-role) deve ser a única implementação, removendo o código de resolução duplicado em auth.py e database.py; (4) próxima decisão: como tratar o ProfileCache — adapter Redis/InMemory ou manter inline.
- **Timestamp:** 11:32

## D3 - ProfileCache: adapter formal com InMemoryProfileCache
- **Pergunta:** O ProfileCache deve ser extraído como adapter formal (protocolo com RedisProfileCache e InMemoryProfileCache injetável) ou corrigido inline no IdentityResolver (apenas fix de connection pool e TTL configurável)?
- **Opcoes consideradas:** A) Fix inline — Redis client criado uma vez no __init__ do IdentityResolver, TTL via settings, sem seam formal; B) Adapter formal — protocolo ProfileCache com get/set/invalidate, implementações RedisProfileCache (produção) e InMemoryProfileCache (testes), injetado no IdentityResolver.
- **Decisao:** Opção B — adapter formal ProfileCache
- **Razao:** Aceita a recomendação. Sem o seam, testar IdentityResolver exige patch em redis.from_url inline — o mesmo problema de imports inline que o Diagnosis apontou como barreira de onboarding. InMemoryProfileCache injetável elimina a dependência de Redis nos testes. O método invalidate(user_id) (necessário para corrigir o bug de identidade stale pós-mudança de role/hospital) só pode existir como API explícita com o seam formal.
- **Implica:** (1) novo protocolo ProfileCache com métodos get(user_id) → dict | None, set(user_id, profile), invalidate(user_id); (2) RedisProfileCache usa connection pool criado uma vez (não por request); (3) TTL configurável via settings (padrão 900s); (4) IdentityResolver recebe ProfileCache via injeção no __init__; (5) próxima decisão: onde vivem os novos módulos (IdentityResolver, ProfileCache) no layout de pastas do backend.
- **Timestamp:** 11:34

## D4 - Localização dos novos módulos: backend/core/
- **Pergunta:** Onde devem viver IdentityResolver e ProfileCache no layout de pastas do backend — em backend/middleware/, em backend/core/ ou em novo backend/auth/?
- **Opcoes consideradas:** A) backend/middleware/ — co-localização com auth.py, mas cria dependência invertida (core/database.py importaria de middleware/); B) backend/core/ — entra na camada de infraestrutura existente, database.py importa do mesmo pacote, direção de dependência já usada hoje; C) backend/auth/ — novo módulo top-level, separação conceitual limpa mas overhead sem ganho de locality.
- **Decisao:** Opção B — backend/core/identity.py e backend/core/profile_cache.py
- **Razao:** Aceita a recomendação. core/ já é o ponto de gravidade de infra (toda a codebase importa core.config e core.database). Colocar IdentityResolver em core/identity.py preserva a direção de dependência existente (middleware → core, api → core) sem inverter nem criar novo módulo top-level. ProfileCache fica naturalmente ao lado de core/cache.py.
- **Implica:** (1) dois novos arquivos: backend/core/identity.py (IdentityResolver + BearerStrategy + CookieStrategy) e backend/core/profile_cache.py (protocolo ProfileCache + RedisProfileCache + InMemoryProfileCache); (2) backend/middleware/auth.py e backend/core/database.py passam a importar de core.identity; (3) nenhum novo módulo top-level criado; (4) próxima decisão: estratégia de migração — big bang (um único PR) ou incremental (IdentityResolver ao lado do código existente primeiro).
- **Timestamp:** 11:36

## D5 - Estratégia de migração: big bang em único PR
- **Pergunta:** A migração deve ser feita em um único PR (big bang) ou em duas fases (Fase 1: criar IdentityResolver sem ativar; Fase 2: substituir consumers)?
- **Opcoes consideradas:** A) Big bang — um único PR cria core/identity.py + core/profile_cache.py, atualiza middleware/auth.py e core/database.py, limpa boilerplate dos 3 arquivos de teste; B) Incremental — Fase 1 cria e testa os novos módulos em isolamento sem tocar em produção, Fase 2 substitui consumers.
- **Decisao:** Opção A — big bang em único PR
- **Razao:** Nenhum sprint ativo está modificando auth.py (confirmado pelo Diagnosis). A extração é cirúrgica: 2 novos arquivos em core/, edições localizadas em auth.py e database.py. Interface HTTP externa (cookies, JWT, endpoints) não muda — apenas estrutura interna. O incremental criaria janela de inconsistência onde IdentityResolver existe mas não está ativo, incentivando postergação da Fase 2 com risco de divergência entre código novo e legado.
- **Implica:** (1) o PR inclui: core/identity.py, core/profile_cache.py, edição de middleware/auth.py, edição de core/database.py, limpeza dos 3 arquivos de teste (boilerplate de 4 patches → fixture de IdentityResolver com InMemoryProfileCache); (2) os fallbacks duplicados em utils/session.py (require_role e get_current_user que re-leem session do cookie) viram código morto e devem ser removidos no mesmo PR — request.state.session passa a ser garantidamente populado pelo middleware via IdentityResolver; (3) o PR deve ter smoke test de Bearer token end-to-end como gate antes do merge.
- **Timestamp:** 11:38

