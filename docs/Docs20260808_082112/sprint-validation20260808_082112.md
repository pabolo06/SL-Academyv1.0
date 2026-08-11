# Validacao do plano de sprints

## Status: READY_FOR_APPROVAL

Projeto: `reenvio-convite-pendente`
Plano analisado: `sprints20260808_082112.json`
SPEC analisada: `SPEC20260808_082112.md`

Leitura completa realizada. O plano possui 8 sprints e 25 features. O arquivo de sprints foi atualizado e revalidado.

## 1. Cobertura

### User stories da SPEC

| ID da SPEC | Requisito | Sprint | Status |
|---|---|---|---|
| US-01 | Identificar pendentes somente por `activation_status: pending` | S3, S5, S6, S7 | COBERTA |
| US-02 | Manager, sessao autoritativa e isolamento por `hospital_id` | S1, S3, S7 | COBERTA |
| US-03 | Reenvio manual, link sanitizado, copia e sem envio automatico | S3, S6, S7 | COBERTA |
| US-04 | `recovery` substitui convite anterior e teste real | S3, S7 | COBERTA |
| US-05 | Validade global de 7 dias e `otp_expiry=604800` | S2, S6, S7, S8 | COBERTA |
| US-06 | Cota compartilhada de 3 por hospital e convidado | S1, S3, S7 | COBERTA |
| US-07 | Janela deslizante de 24 horas e `Retry-After` | S1, S3, S6, S7 | COBERTA |
| US-08 | Reserva atomica, release seguro e sem retry externo | S1, S3, S4, S7 | COBERTA |
| US-09 | Loading por usuario, idempotencia e bloqueios temporarios | S2, S3, S5, S6, S7 | COBERTA |
| US-10 | Ativacao concorrente retorna 409 e recarrega lista | S3, S6, S7 | COBERTA |

### Lacunas ou cobertura parcial

1. **[RESOLVIDA] S2/feat-004 e S8/feat-025: verificacao remota de `otp_expiry`.** O plano agora aponta `.github/workflows/ci.yml`, os jobs `deploy-staging` e `deploy-production`, a execucao antes do deploy, a falha por divergencia e o artefato preservado sem secrets.

2. **[RESOLVIDA] S3/feat-008 e feat-010, S5/feat-017: timeouts do backend.** O plano explicita RPCs em 5s, Supabase Auth com `connect=3s`, `write=5s`, `read=10s`, total de 15s, timeout cliente de 20s e ausencia de retry automatico.

3. **[RESOLVIDA] S8/feat-025: checklist de seguranca de sessao e transporte.** O criterio final agora explicita `sl_academy_session` (`Secure`, `HttpOnly`, `SameSite`), CORS/HTTPS e preservacao dos headers existentes.

### Scope creep e conflitos

4. **[RESOLVIDO] Metadados do projeto.** A descricao agora informa que somente gestores com papel `manager` podem gerar ou regerar links.

5. **[SEM SCOPE CREEP NAS FEATURES]** As 25 features mapeiam requisitos da SPEC. O endpoint de status, a reconciliacao e a limpeza operacional nao sao escopo extra; estao explicitamente definidos na SPEC.

## 2. Dependencias

6. **[COERENTE]** A ordem S1 -> S2 -> S3 -> S4 -> S5 -> S6 -> S7 -> S8 respeita a cadeia database -> backend -> status/limpeza -> contratos frontend -> UI -> testes backend/integracao -> testes frontend/seguranca. Nao ha dependencia circular nem frontend anterior ao backend consumido.

7. **[RESOLVIDO] S1 para S3/S4.** Os nomes e contratos de reserva, complete, release, consulta e recuperacao de lease foram adicionados aos `key_interfaces` e aos handoffs.

## 3. Sizing

8. **[RESOLVIDO] S7.** A etapa final foi dividida em S7, com testes backend e integracao real, e S8, com testes frontend e seguranca final; ambas permanecem em 3 rounds.

9. **[RESOLVIDO] S2 e S3.** As duas sprints permanecem com quatro features, mas passam a 4 rounds, dentro do novo limite configurado.

10. **[RESOLVIDO] S6.** A sprint passa a 4 rounds para comportar UI, modal, estados de erro, consulta manual e persistencia em `sessionStorage`.

## 4. Criterios de aceite

11. **[RESOLVIDO] S1/feat-001, criterio 2.** O schema ficou restrito aos invariantes de timestamps, e as transicoes passaram a ser verificadas pelas RPCs e testes de contrato.

12. **[RESOLVIDO] S4/feat-014, criterio 2.** A retencao agora e exatamente 72 horas, explicitando 24 horas mais margem fixa de 48 horas.

13. **[RESOLVIDO] S6/feat-019, criterio 3.** O texto obrigatorio de falha de copia foi incluido literalmente.

14. **[RESOLVIDO] S6/feat-020.** A matriz dos tres codigos agora fixa bloqueio da linha, preservacao da chave e consulta manual, incluindo o caso de reconciliacao.

15. **[RESOLVIDO] S7/feat-023.** O criterio agora exige ambiente remoto controlado nao produtivo, dados isolados, secrets do CI, limpeza e falha do job sem skip silencioso.

16. **[RESOLVIDO] S8/feat-025.** Os casos de 404, propriedades de resposta, comandos de validacao, suites e fluxos de regressao agora estao explicitamente definidos.

## 5. Hints e contexto

17. **[RESOLVIDO] S1/S3/S4.** Os nomes das RPCs e retornos esperados estao explicitados e referenciados pelos sprints dependentes.

18. **[RESOLVIDO] S6.** O handoff referencia `AuthContext`, `useAuth` e `backend/middleware/auth.py`, deixando claro que o tenant vem da sessao e nunca do request do cliente.

19. **[RESOLVIDO] S2/S7/S8.** O plano aponta `.github/workflows/ci.yml`, os dois jobs de deploy, o script e `artifacts/supabase-auth-config-verification.json`.

20. **[OBSERVACAO]** Os arquivos novos listados nos hints (`invite_resend_service.py`, migration 058, testes e `verify_supabase_auth_config.py`) ainda nao existem no projeto. Isso e esperado para uma feature planejada e nao e uma lacuna por si so.

## Resultado da revalidacao

Todos os ajustes aprovados foram aplicados ao arquivo de sprints:

1. Autorizacao exclusiva para `manager`.
2. Gate remoto de `otp_expiry=604800` nos jobs de deploy, com falha por divergencia e artefato sem secrets.
3. Timeouts de Redis, RPCs, Supabase Auth e cliente explicitados.
4. Criterios de transicao, retencao, copia, reconciliacao, seguranca, 404 e testes realistas tornados verificaveis.
5. Handoffs com nomes/contratos das RPCs e origem autoritativa do `hospital_id` documentados.
6. S7 dividido em S7/S8; S2, S3 e S6 passaram a 4 rounds; o limite global foi ajustado para 4.

Revalidacao estrutural concluida: JSON valido, 8 sprints, 25 features unicas, indices sequenciais, dependencias aciclicas e todos os requisitos da SPEC com cobertura.
