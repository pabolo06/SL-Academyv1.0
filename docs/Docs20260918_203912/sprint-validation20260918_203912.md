# Validação de sprints — sobreaviso-lancamento-por-turno

Data da revisão: 2026-09-20  
Fonte comparada: `SPEC20260918_203912.md` e `sprints20260918_203912.json`.

## Status geral

**AJUSTES APLICADOS — pronto para aprovação do usuário.** Todas as lacunas e ambiguidades identificadas nesta revisão foram incorporadas ao plano; o aceite final do usuário ainda é necessário.

## Cobertura da SPEC

| ID | Status | Requisito da SPEC | Cobertura no plano | Parecer |
|---|---|---|---|---|
| S1 | RESOLVIDO | `GET /api/schedule/shifts` retorna no máximo 24 turnos por hospital. | `sprint-001` / `feat-001` exige o teto e `feat-003` exige seu teste de regressão. | Cobertura completa. |
| S2 | RESOLVIDO | Logs devem usar somente correlação curta, determinística e não reversível via HMAC server-side da `Idempotency-Key`; a chave bruta não pode ser registrada. | `sprint-003` / `feat-006` e `feat-010` exigem HMAC, segredo server-side, ausência de chave bruta e teste automatizado. | Cobertura completa. |
| S3 | RESOLVIDO | O endpoint de lote tem contrato estrito; `hospital_id`, `actor_id`, `specialty_id`, horários e todo campo extra são rejeitados. | `sprint-002` / `feat-008` exige rejeição `422` e `feat-007` exige os testes. | Cobertura completa. |
| S4 | RESOLVIDO | O contato do lote deve estar no tenant, ativo e não removido antes de derivar a especialidade. | `sprint-002` / `feat-004` e `feat-007` tornam `is_active=true`, `deleted_at IS NULL` e isolamento testáveis. | Cobertura completa. |
| S5 | RESOLVIDO | Em `409`, a UI oferece recarga da escala por `load()` para conferência antes de “Conferi, lançar novamente”. | `sprint-005` / `feat-016` e `feat-017` exigem a ação e seu teste. | Cobertura completa. |
| S6 | RESOLVIDO | Em `429`, a UI deve apresentar `Retry-After`. | `sprint-004` / `feat-013` e seus hints exigem propagação pelo cliente; `sprint-005` já apresenta a informação. | Cobertura completa. |

### Mapeamento das stories e dos requisitos funcionais

| Requisito / story | Sprints que cobrem | Status |
|---|---|---|
| US-01 — listar turnos do tenant, ordenar e exibir ativos | `sprint-001`, `sprint-004`, `sprint-005` | Coberto. |
| US-02 — selecionar contato, datas e turnos | `sprint-001`, `sprint-002`, `sprint-005` | Coberto. |
| US-03 — prévia e limite de 250 | `sprint-002`, `sprint-005` | Coberto. |
| US-04 — derivar períodos, fuso e virada de dia | `sprint-002`, `sprint-005` | Coberto. |
| US-05 — criação atômica, idempotência e recuperação de conflito | `sprint-002`, `sprint-003`, `sprint-004`, `sprint-005` | Coberto. |
| US-06 — sessão, papel, RLS, CSRF, rate limit e integridade | `sprint-001`, `sprint-002`, `sprint-003` | Coberto. |
| Preservar fluxo individual, sobreposição permitida e tela médica inalterada | `sprint-002`, `sprint-003`, `sprint-005` | Coberto. |
| Sem migration, schema/RPC novos ou integração com slots/trocas/faturamento | `sprint-001`, `sprint-002`, `sprint-005` | Coberto. |

### Scope creep

Nenhum. As cinco sprints permanecem dentro do escopo da SPEC.

## Dependências e sequência

| ID | Status | Parecer |
|---|---|---|
| S7 | APROVADO | `sprint-001` estabelece contrato/modelos antes do serviço de lote da `sprint-002`. |
| S8 | APROVADO | A divisão respeita a condição obrigatória: `sprint-002` entrega rota protegida, persistência e rejeição `422` da chave ausente/vazia/acima de 255; `sprint-003` recebe apenas reserva/replay/409, rate limit, HMAC e seus testes. |
| S9 | APROVADO | `sprint-004` vem após o endpoint e `sprint-005` após a camada de API. Não há ciclo de dependências. |
| S10 | OBSERVAÇÃO | `sprint-004` depende também da `sprint-002`, embora consuma apenas o contrato HTTP consolidado na `sprint-003`. É uma dependência redundante, mas não bloqueia nem inverte a ordem. |

## Sizing

| ID | Status | Parecer |
|---|---|---|
| S11 | RESOLVIDO | A antiga sprint 002 foi dividida funcionalmente entre `sprint-002` (derivação, persistência, rota e chave obrigatória) e `sprint-003` (reserva/replay/409, rate limit, HMAC e testes). Nenhuma versão planejada do endpoint aceita lote sem `Idempotency-Key`. |
| S12 | APROVADO COM ATENÇÃO | `sprint-005` é grande, porém coesa e limitada à página existente; três rounds são plausíveis se os contratos da `sprint-004` estiverem estáveis. |
| S13 | APROVADO | `sprint-001`, `sprint-003` e `sprint-004` têm escopo e estimativas proporcionais. |

## Critérios de aceite

| ID | Status | Parecer |
|---|---|---|
| S14 | RESOLVIDO | S1–S6 agora possuem comportamento observável e cobertura de teste definida. |
| S15 | APROVADO | Os demais critérios definem códigos HTTP, contratos, ordem de validações, valores de persistência, estados de UI ou testes observáveis. |

## Hints e contexto

| ID | Status | Parecer |
|---|---|---|
| S16 | APROVADO | As sprints referenciam arquivos existentes, interfaces e restrições arquiteturais relevantes. As dependências posteriores apontam para os contratos criados nas anteriores. |
| S17 | RESOLVIDO | Os hints da `sprint-003` registram o segredo/mecanismo HMAC e os da `sprint-004` registram a interface de `Retry-After` do wrapper. |

## Ajustes aplicados

1. Incluído teto de 24 turnos e teste de regressão na sprint 001.
2. Incluídos correlação HMAC server-side, proibição de chave bruta e teste na sprint 003.
3. Tornados estritos e testáveis a rejeição `422` de campos extras e a validação de contato ativo, não removido e do tenant.
4. Incluídas recarga da escala no fluxo `409` e propagação/teste de `Retry-After` no fluxo `429`.
5. Dividida a antiga sprint 002 em duas metades sequenciais dentro das sprints 002 e 003, preservando a condição de que nenhuma rota de lote aceite requisição sem `Idempotency-Key`.

## Histórico

- 2026-09-20 — Relatório inicial criado; nenhum arquivo de sprints foi alterado.
- 2026-09-20 — Ajustes aprovados pelo usuário aplicados em `sprints20260918_203912.json`; JSON validado com 5 sprints e 17 features.
