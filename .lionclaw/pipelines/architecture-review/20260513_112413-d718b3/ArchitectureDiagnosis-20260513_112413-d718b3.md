# Architecture Diagnosis: SL Academy Platform (Oslo)
**Data:** 2026-05-13
**Run:** 20260513_112413-d718b3
**Candidato escolhido:** C1 — Auth Middleware: validacao de token embutida sem seam testavel

## Causa raiz

O seam entre "rotear requisicoes HTTP" e "resolver token em identidade de usuario" nao existe. Toda a logica de resolucao de identidade esta embutida como closure privada (`_validate_sync`, 180 linhas) dentro do metodo `_get_session_from_bearer` da classe `SessionValidationMiddleware`. Isso forca tres consequencias estruturais: (1) `get_db()` em `database.py` reimplementa a mesma cascata de resolucao de credencial com ordem de prioridade **divergente** (Bearer-primeiro vs cookie-primeiro), criando risco de identidade inconsistente; (2) testar qualquer rota protegida exige patch de 3+ targets porque nao ha ponto unico de injecao de identidade; (3) adicionar nova estrategia de autenticacao (API key, mTLS, service-to-service) exigiria editar o interior da closure, violando locality.

## Evidencias por arquivo

### backend/middleware/auth.py:110-318
- **Finding:** `_get_session_from_bearer` e um metodo de 208 linhas que contem uma closure interna `_validate_sync` (linhas 127-306) com 6 responsabilidades distintas embutidas: (a) decodificacao manual de header JWT via base64 (linhas 144-153), (b) tres tentativas de decode com python-jose com opcoes progressivamente relaxadas (linhas 162-184), (c) fallback HTTP sincrono para Supabase Auth API via `urllib.request.urlopen` (linhas 205-233), (d) leitura de cache Redis de profile (linhas 236-260), (e) lookup de profile no DB via Supabase (linhas 263-281), (f) escrita de cache Redis de profile (linhas 283-296). Tudo empacotado em `run_in_executor` com timeout de 10s (linhas 308-312).
- **Impact:** Impossivel testar qualquer uma dessas 6 responsabilidades isoladamente. Um bug no decode JWT nao pode ser verificado sem disparar tambem o cache Redis e o profile lookup. A closure nao pode ser reutilizada por `get_db()` ou qualquer outro consumidor de identidade.

### backend/middleware/auth.py:70-75 vs backend/core/database.py:55-73
- **Finding:** Ordem de prioridade de resolucao de identidade DIVERGENTE entre os dois modulos. No middleware `dispatch()` (auth.py linhas 70-75), a precedencia e: **cookie primeiro** → Bearer segundo. Em `get_db()` (database.py linhas 55-73), a precedencia e: **Bearer primeiro** → cookie segundo → service-role terceiro. Uma requisicao que chegue com AMBOS (cookie + Authorization header) pode ser autenticada como usuario A pelo middleware e operar no banco como usuario B via `get_db()`.
- **Impact:** Risco de inconsistencia de identidade em requisicoes com credenciais multiplas. O RLS do PostgreSQL aplicaria policies para um usuario diferente daquele que o middleware autorizou. Em cenario de ataque, um token expirado no header poderia ser ignorado pelo middleware (que usaria o cookie valido), mas `get_db()` usaria esse token expirado para autenticar no PostgREST.

### backend/middleware/auth.py:127-131, 159, 206-207, 239-240
- **Finding:** A closure `_validate_sync` faz 7 imports inline dentro do corpo da funcao: `json` (linhas 128, 219, 239, 286), `os` (linha 129), `base64` (linha 146), `core.config.settings` (linhas 131, 208), `core.secrets.JWT_SECRET_RESOLVED` (linha 132), `jose.jwt` (linha 159), `urllib.request` (linhas 206-207), `redis` (linha 240). Imports inline escondem dependencias reais do modulo e impedem analise estatica ou injecao em testes.
- **Impact:** Ferramentas de analise de dependencias (import graph, linting) nao detectam que o middleware depende de `jose`, `urllib.request`, `redis`, `core.secrets`. Mocking dessas dependencias em testes exige knowledge interno da implementacao.

### backend/tests/test_rostering_routes.py:54-62, test_sprint0_routes.py:51-55, test_shift_swap_routes.py:71-76
- **Finding:** Para contornar a ausencia de seam de identidade, cada arquivo de teste precisa: (1) fazer `patch("core.database.Database")` ANTES de importar a app (linhas 19-23 em test_sprint0, 22-26 em test_rostering, 71-75 em test_shift_swap); (2) fazer `patch("middleware.auth.session_manager.get_session")` (middleware layer); (3) fazer `patch("utils.session.session_manager.get_session")` (dependency layer); (4) fazer `app.dependency_overrides[get_current_user]`. Sao 4 pontos de patch por teste. Esse boilerplate esta copiado identicamente em 3 arquivos de teste.
- **Impact:** Cada novo arquivo de teste precisa copiar ~20 linhas de boilerplate de auth bypass. Se a estrategia de auth mudar (ex: novo campo na sessao), todos os 3 arquivos precisam ser atualizados. A cerimonia de setup e tao grande que desencoraja a criacao de novos testes.

### backend/middleware/auth.py:342-344 vs backend/utils/session.py:177
- **Finding:** `require_role` (auth.py linha 344) e `get_current_user` (session.py linha 177) implementam a mesma logica de fallback: `getattr(request.state, "session", None) or session_manager.get_session(request)`. Ambos re-leem a sessao do cookie caso `request.state.session` nao exista, duplicando o decrypt de Fernet.
- **Impact:** Se o middleware nao rodar (ex: rota nao protegida que usa `get_current_user` diretamente), o cookie e decifrado duas vezes — uma por `get_current_user` e outra por `require_role` se ambos estiverem na mesma rota. Alem disso, qualquer mudanca no schema da sessao (ex: adicionar campo obrigatorio) precisa ser propagada para os dois fallbacks.

### backend/core/database.py:64-67
- **Finding:** `get_db()` tenta ler `request.state.session.access_token` (linha 66), um campo que so existe em sessoes criadas via cookie (`session_manager.create_session` em session.py linha 59). Sessoes criadas por `_get_session_from_bearer` (auth.py linhas 298-306) NAO incluem `access_token` — incluem apenas `user_id`, `email`, `hospital_id`, `role`, `created_at`, `last_activity`. Resultado: quando a autenticacao vem via Bearer token, `get_db()` nao encontra `access_token` na sessao e cai para o fallback de service-role (linha 73), que BYPASSA RLS.
- **Impact:** Requisicoes autenticadas via Bearer token operam no banco com service-role key (sem RLS), podendo acessar dados de outros hospitais. Isso anula o isolamento multi-tenant para clientes que usam API diretamente (mobile, integracao).

## Call sites afetados

- **89 endpoints** dependem diretamente da resolucao de identidade: 58 usam `Depends(get_current_user)` e 31 usam `Depends(require_role(...))`, distribuidos por 15 arquivos de routes.
- **59 endpoints** usam `Depends(get_db)`, que reimplementa a cascata de resolucao de token com ordem divergente, distribuidos por 15 arquivos de routes.
- **3 arquivos de teste** (`test_sprint0_routes.py`, `test_rostering_routes.py`, `test_shift_swap_routes.py`) copiam o boilerplate de 4 patches para contornar a falta de seam.
- Qualquer futuro arquivo de teste para rotas protegidas herdara a mesma cerimonia.

## Seams atuais

- **`session_manager` (singleton global em session.py:158):** Separa "cifrar/decifrar cookie" do middleware. Porem e consumido diretamente em 3+ locais (middleware dispatch, get_current_user, require_role) sem interface intermediaria. E um seam parcial — cobre sessoes via cookie mas nao cobre sessoes via Bearer.
- **`get_current_user` (FastAPI dependency em session.py:169):** Pode ser substituido via `app.dependency_overrides` em testes. E o seam mais proximo de uma interface de identidade, mas o middleware resolve identidade internamente ANTES desse dependency ser invocado — entao ele nao controla o middleware layer.
- **`get_db` (FastAPI dependency em database.py:44):** Separa "obter client DB autenticado" de "route handler". Substituivel em testes. Porem reimplementa resolucao de token internamente, anulando parcialmente o seam do middleware.

## Seams ausentes

- **`TokenValidator` / `BearerTokenResolver`:** Nao existe interface entre "receber um token string" e "devolver sessao validada (ou None)". A logica esta embutida na closure `_validate_sync`, inacessivel externamente. Este e o seam critico ausente — sem ele, nenhum consumidor pode resolver Bearer tokens sem reimplementar a logica.
- **`IdentityResolver`:** Nao existe contrato compartilhado entre middleware e `get_db()` para "dado um Request, qual e a identidade do usuario?". Cada um reimplementa a cascata com ordem diferente. Um `IdentityResolver` com interface `resolve(request) -> Session | None` eliminaria a divergencia.
- **`ProfileCache`:** A logica de cache Redis de profile (auth.py linhas 236-296) esta inline na closure, sem seam para trocar por cache em memoria em testes ou desabilitar em dev. Dois adapters (Redis e in-memory) ja justificariam o seam.

## Categoria de dependencias

| Dep | Categoria | Estrategia de teste recomendada |
|---|---|---|
| python-jose (JWT decode) | In-process | Testar diretamente com tokens sinteticos gerados em fixture; nenhum adapter necessario |
| cryptography/Fernet (session encrypt) | In-process | Testar diretamente — ja funciona assim em test_session_sliding.py |
| Supabase Auth API (`/auth/v1/user`) | Verdadeiramente externo (Mock) | Mock via porta injetada no futuro `TokenValidator`; teste fornece stub que retorna user_id fixo |
| Redis (profile cache) | Local-substituivel | Adapter `ProfileCache` com implementacao `InMemoryCache` para testes e `RedisCache` para producao |
| Supabase PostgreSQL (profile lookup via supabase-py) | Remoto mas proprio (Ports & Adapters) | Porta `ProfileRepository` + adapter Supabase + adapter in-memory para testes |
| core.secrets.JWT_SECRET_RESOLVED | In-process | Valor estatico; em testes, setar via env var ou fixture |
| core.config.settings | In-process | Ja patcheavel via `patch("core.config.settings")` |

## Impacto em testes/manutencao/performance

- **Testabilidade:** A cerimonia de 4 patches por arquivo de teste e a barreira mais visivel. Nenhum teste existente verifica a logica de resolucao de Bearer token (decode JWT, fallback remoto, cache Redis) isoladamente — apenas testes end-to-end com mocks grosseiros de `session_manager.get_session`. O fluxo Bearer-to-session tem ZERO cobertura direta.
- **Manutencao:** Qualquer mudanca na estrategia de autenticacao (ex: adicionar API key, mudar audience do JWT, trocar cache TTL) exige editar a closure `_validate_sync` em auth.py E potencialmente `get_db` em database.py. Nao ha um unico lugar para modificar. Desenvolvedores novos levam tempo para entender que a resolucao de identidade acontece em 2 lugares com semanticas diferentes.
- **Performance:** A chamada sincrona `urllib.request.urlopen` (linha 218) bloqueia uma thread do executor por ate 5s (timeout da chamada) + 10s (timeout do executor). Em cenario de JWT secret nao configurado ou invalido, TODAS as requisicoes Bearer pagam essa latencia. A conexao Redis sincrona (linha 244-247, timeout 1s) adiciona latencia mesmo em cenarios normais.
- **Seguranca:** A divergencia Bearer-primeiro vs cookie-primeiro entre `get_db` e middleware cria superficie para ataques de confusao de identidade. O bypass de RLS quando Bearer token nao inclui `access_token` na sessao compromete isolamento multi-tenant.

## Riscos se nada for feito

- **Testabilidade se deteriora linearmente:** Cada novo arquivo de teste para rotas protegidas copia 20+ linhas de boilerplate. Com 15 arquivos de routes e apenas 3 arquivos de teste, os 12 restantes herdarao a mesma cerimonia — ou simplesmente nao serao testados.
- **Divergencia de identidade se amplifica:** Se uma nova estrategia de autenticacao for adicionada (API key para integracao com EHR, por exemplo), ela precisara ser implementada em AMBOS os locais (middleware e get_db), com risco de divergencia adicional.
- **Bypass de RLS em producao:** Requisicoes Bearer token ja operam sem RLS (service-role fallback em get_db linha 73). Conforme mais clientes usam API diretamente (mobile app, integracoes FHIR), o risco de acesso cross-tenant cresce proporcionalmente.
- **Onboarding degradado:** Novos desenvolvedores precisam entender a interacao entre 3 arquivos (auth.py, database.py, session.py) para modificar qualquer aspecto da autenticacao. A closure de 180 linhas com 7 imports inline e uma barreira cognitiva significativa.
- **Bugs de cache silenciosos:** O cache Redis de profile (TTL 15min) nao tem invalidacao explicita. Se um usuario trocar de hospital ou role, requisicoes Bearer continuam servindo a identidade antiga por ate 15 minutos. Sem seam de cache, nao ha onde injetar invalidacao.
