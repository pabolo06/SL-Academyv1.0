# Validation Report

## Status: FAIL

## Completude (Decisions → SPEC)

Todos os itens do Decisions estão cobertos na SPEC.

- **D1 (IdentityResolver unificado):** Coberto em §3, §5.2, §6.2, §6.3, §6.4. Middleware e `get_db` consomem o mesmo seam. ✓
- **D2 (Bearer-first):** Coberto em §3, §5.2, §5.3. Cascata Bearer→Cookie→service-role definida uma única vez; middleware inverte ordem interna. ✓
- **D3 (ProfileCache adapter formal):** Coberto em §3, §5.1, §6.1. Protocolo `ProfileCache` com `get/set/invalidate`, `InMemoryProfileCache` e `RedisProfileCache` com connection pool criado no `__init__`, TTL configurável (padrão 900s). ✓
- **D4 (Localização backend/core/):** Coberto em §3, §4, §6.1, §6.2. Arquivos em `backend/core/identity.py` e `backend/core/profile_cache.py`. ✓
- **D5 (Big bang, único PR):** Coberto em §7 (7 commits, PR único), §8.2 (smoke test Bearer como gate), §6.5 (fallbacks de `session.py` removidos no mesmo PR). ✓
- **Implicação de D5 — fallbacks em `utils/session.py` e `require_role`:** Cobertos em §6.3 (fallback de `require_role` linha 344) e §6.5 (`get_current_user` e `get_session_safe`). ✓

## Consistência Interna da SPEC

[CONFLICT] **Checklist §6.1 exige "Imports no topo do arquivo (sem inline imports)" mas o código de referência de `RedisProfileCache` em §5.1 contém imports inline dentro de métodos:**

- Método `_client()` em §5.1 (linha `import redis as _redis` dentro do corpo do método)
- Método `get()` em §5.1 (linha `import json` dentro do corpo do método)
- Método `set()` em §5.1 (linha `import json` dentro do corpo do método)

O conflito é interno à SPEC e contradiz tanto o checklist de §6.1 quanto a motivação de D3 — que foi aprovado precisamente para eliminar "o mesmo problema de imports inline que o Diagnosis apontou como barreira de onboarding" (Decisions.md, D3, razão). O Diagnosis (§findings auth.py:127-131) documenta que imports inline "escondem dependências reais do módulo e impedem análise estática ou injeção em testes". O desenvolvedor que implementar `profile_cache.py` receberá instruções contraditórias: o checklist diz "sem inline imports", mas a implementação de referência mostra inline imports. A implementação correta é seguir o checklist (imports no topo), e o código de referência em §5.1 deve ser corrigido para refletir isso.

## Consistência Database ↔ Backend

Não aplicável a este pipeline (architecture-review não inclui schema de banco como artefato de decisão). A SPEC não altera schema, migrations nem queries — apenas refatora a camada de middleware/auth sem tocar em tabelas.

## Resumo

- Total de issues: 1
- [MISS]: 0
- [CONFLICT]: 1
