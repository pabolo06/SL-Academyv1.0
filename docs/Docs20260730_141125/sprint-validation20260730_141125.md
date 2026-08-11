# Validacao do plano de sprints

Projeto: oslo-lgpd-security-hardening  
SPEC: .lionclaw/Security/SPECsecurity-20260730_141125.md  
Plano: docs/Docs20260730_141125/sprints20260730_141125.json  
Data da validacao: 2026-07-30

## 1. Resultado executivo

**Status geral: PLANO AJUSTADO E REVALIDADO.**

A SPEC define oito findings de seguranca, SEC-001 a SEC-008. Todos continuam cobertos por pelo menos uma sprint. O plano foi ajustado de 11 para 12 sprints, mantendo 27 features, sem IDs duplicados e sem scope creep em relacao a esta SPEC.

Os sete ajustes aprovados foram aplicados:

1. Alertas explicitos para indisponibilidade da fonte de revogacao e do rate limiter em S3.
2. Verificacao do contrato completo de .env.example em S2.
3. Matriz transversal de comportamento fail-closed para refresh, logout, purge e rotas administrativas em S3.
4. Assertions de RLS, hospital_id e rejeicao de tenant enviado pelo cliente em S3/S11.
5. Ambiente Python 3.11 e backend/.venv311 como pre-condicao obrigatoria de aceite em S12.
6. Divisao da antiga S11 em S11, regressao backend, e S12, contratos frontend e aceite final.
7. Criterios vagos substituidos por estados, codigos, assertions e verificacoes objetivas.

## 2. Cobertura dos findings da SPEC

| ID da SPEC | Finding | Sprint(s) que cobrem | Status |
|---|---|---|---|
| SEC-001 | Rate limiting de login fail-closed | S2 / feat-005; S11 / feat-025 | COBERTO |
| SEC-002 | Consulta de revogacao fail-closed | S2 / feat-003; S4; S11 / feat-025 | COBERTO |
| SEC-003 | Invalidacao global na exclusao de conta | S1 / feat-002; S5 / feat-011; S9 / feat-020; S11 / feat-025 | COBERTO |
| SEC-004 | Mudanca de papel com revogacao garantida | S5 / feat-012; S9 / feat-021; S11 / feat-025 | COBERTO |
| SEC-005 | Protecao CSRF do purge e mutacoes por cookie | S3 / feat-006 e feat-007; S6 / feat-013 e feat-014; S8/S9; S11/S12 | COBERTO |
| SEC-006 | Validacao estrita de JWT | S2 / feat-004; S4 / feat-009; S11 / feat-025 | COBERTO |
| SEC-007 | Logout com revogacao server-side | S2 / feat-003; S4 / feat-010; S8 / feat-018; S11/S12 | COBERTO |
| SEC-008 | I/O nao bloqueante na rota de IA | S7 / feat-015 e feat-016; S10; S11/S12 | COBERTO |

Nao ha feature da SPEC sem sprint correspondente. Os requisitos de suporte de frontend, contratos de erro, observabilidade, RLS, isolamento por hospital e testes permanecem vinculados aos findings e nao constituem scope creep.

O project.description menciona um programa LGPD mais amplo, incluindo FHIR, fornecedores, consentimento, DPO e incidentes. Esses itens continuam fora desta validacao porque a SPEC fornecida delimita oito findings de seguranca.

## 3. Dependencias revalidadas

**Status: ADEQUADAS, SEM CICLOS E SEM REFERENCIAS FORA DE ORDEM.**

S1 fornece as tabelas; S2 fornece sessao, JWT e rate limiting; S3 fornece CSRF, erros, matriz fail-closed, alertas e verificacoes transversais; S4 integra autenticacao; S5 implementa exclusao e papel; S6 protege purge; S7 implementa IA backend; S8 integra sessao frontend; S9 implementa workflows administrativos; S10 integra IA frontend; S11 testa backend; S12 testa frontend e executa o aceite final.

S6 agora depende somente de S1, S2, S3 e S4. A dependencia anterior em S5 foi removida por nao ser necessaria para o purge.

S12 depende de S1 a S11, garantindo que o aceite frontend e final consuma todos os contratos entregues.

## 4. Sizing revalidado

| ID | Escopo resumido | Rounds | Status |
|---|---|---:|---|
| S1 | Duas tabelas/migrations e RLS | 2 | REALISTA |
| S2 | Sessao, JWT, rate limiting e .env.example | 3 | NO LIMITE, mas coerente |
| S3 | CSRF, erros, alertas e verificacoes transversais | 3 | GRANDE, criterios separados |
| S4 | Login, refresh, /me e logout | 3 | REALISTA |
| S5 | Saga de exclusao e mudanca de papel | 3 | GRANDE, mas delimitada |
| S6 | Dois aliases de purge e dry-run | 2 | REALISTA |
| S7 | I/O async, idempotencia, task, status e reconciliacao | 3 | GRANDE, mas coerente |
| S8 | Wrapper API, CSRF, AuthContext e login | 3 | GRANDE, mas delimitada |
| S9 | Workflows administrativos e quatro componentes | 3 | GRANDE, mas delimitada |
| S10 | Enfileiramento, polling e cinco areas manager | 2 | REALISTA |
| S11 | Regressao backend de seguranca | 3 | REALISTA apos a divisao |
| S12 | Contratos frontend, qualidade e aceite final | 2 | REALISTA |

A maior concentracao de risco da antiga S11 foi removida pela divisao entre S11 e S12.

## 5. Criterios de aceite revalidados

- S1 agora exige inspeção objetiva de indices unicos e DDL sem INSERT artificial ou exposicao de dados sensiveis.
- S2 exige verificar o conjunto de variaveis da secao 5.3 no .env.example, sem segredos reais.
- S3 exige matriz de contratos para indisponibilidade em refresh, logout, purge e rotas administrativas, alem de metricas e alertas operacionais.
- S3 e S11 exigem assertions de RLS ativo, filtro hospital_id e rejeicao de tenant fornecido pelo cliente nas queries relevantes.
- S5 define status failed ou pending/processing, last_error_code estavel e ausencia de completed em falhas.
- S9 e S10 usam assertions de componentes para breakpoints, loading e estados responsivos, sem criterio subjetivo de UX.
- S12 bloqueia o aceite quando Python 3.11 ou backend/.venv311 nao estiver funcional; registrar a limitacao nao e suficiente.

Os criterios permanecem verificaveis por testes, contratos HTTP, estados, headers, assertions, timeouts e comandos de qualidade.

## 6. Hints e contexto

Os hints foram atualizados para incluir .env.example, o alerta de dependencia indisponivel, a matriz fail-closed, as verificacoes tenant-specific e a pre-condicao de Python 3.11/backend/.venv311.

S11 ficou restrita aos arquivos e interfaces backend. S12 recebeu os arquivos frontend e as interfaces fetchApi, getCsrfToken e os codigos de erro usados pelos contratos.

## 7. Estado final

- SPEC lida integralmente.
- Plano original lido integralmente.
- Estrutura e caminhos principais dos hints verificados no projeto.
- Ajustes 1 a 7 aplicados ao plano de sprints.
- Plano JSON valido.
- Total: 12 sprints e 27 features.
- Nenhuma feature duplicada.
- Nenhuma dependencia desconhecida ou fora de ordem.
- Cobertura SEC-001 a SEC-008 preservada.
- Relatorio persistente atualizado.
