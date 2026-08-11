# Relatório de validação do plano de sprints

**Projeto:** Resultados operacionais do PA - reinício  
**SPEC:** `C:\Users\pablo\OneDrive\Documentos\Oslo\docs\Docs20260722_120612\SPEC20260722_120612.md`  
**Plano:** `C:\Users\pablo\OneDrive\Documentos\Oslo\docs\Docs20260722_120612\sprints20260722_120612.json`  
**Status:** AJUSTES A1-A8 APLICADOS; aguardando aprovação do plano.

## 1. Cobertura

### Resultado

**Status: COBERTURA COMPLETA.** A SPEC possui 17 stories, quatro tabelas novas, regras de T0, contratos backend, quatro rotas frontend, estados de UI, segurança, privacidade, auditoria e regras de escopo. Todas têm pelo menos uma sprint correspondente.

| Escopo da SPEC | Cobertura |
|---|---|
| US-01 acesso à área | S8, S11, S13 |
| US-02 contexto analítico reproduzível | S3, S6, S7, S8, S11, S13 |
| US-03 histórico com filtros | S5, S10, S13 |
| US-04/US-05 convênios | S3, S9, S12, S13 |
| US-06/US-07 lançamento e consistência | S1, S4, S9, S12, S13 |
| US-08/US-09/US-10 correção, anulação e reabertura | S1, S4, S9, S12, S13 |
| US-11 cadeia de versões | S1, S5, S10, S12, S13 |
| US-12 T0 e adesão | S2, S6, S7, S11, S12, S13 |
| US-13 taxas derivadas | S6, S7, S11, S12, S13 |
| US-14 comparação antes/depois | S7, S11, S12, S13 |
| US-15 lacunas e estados sem inferência | S7, S11, S12, S13 |
| US-16 tabela e gráficos consistentes | S7, S11, S12, S13 |
| US-17 histórico após desativação | S3, S5, S7, S9, S10, S11, S12, S13 |

**Lacunas críticas:** nenhuma identificada.  
**Scope creep:** nenhum identificado; rate limiting, auditoria, RLS, paginação, precisão, estados de UI e proteção de privacidade estão previstos na SPEC.  
**Contagem:** 13 sprints e 30 features do plano, todas associadas a partes explícitas da SPEC.

## 2. Dependências

**Status: ADEQUADAS, sem ciclos.** A ordem efetiva é `S1 -> S2 -> S3 -> S4 -> S5 -> S6 -> S7 -> S8 -> S9 -> S10 -> S11 -> S12 -> S13`. O banco precede o avaliador T0, a análise backend precede a integração final, a API precede o frontend, as leituras precedem a análise, e as validações backend e frontend dependem dos contratos correspondentes.

## 3. Sizing

**Status: AJUSTADO.** S6 foi dividido em análise backend (4 rounds) e S7 em integração final de T0/contexto inativo (4 rounds). A validação final foi dividida em S12 backend/RLS (4 rounds) e S13 frontend/E2E (4 rounds). O limite global foi ampliado para 4 rounds; S5 e S10 permanecem médios com 2 rounds e os demais mantêm estimativas proporcionais ao escopo.

## 4. Critérios de aceitação

**Status: AJUSTADOS E VERIFICÁVEIS.** S4/feat-011 agora exige simulação de timeout/falha, erro não-2xx, ponteiro inalterado, ausência de nova versão e ausência de auditoria parcial. Os sprints frontend e S13 ativam Playwright com viewports `1440x900` e `390x844`, verificando filtros empilhados, tabelas roláveis, diálogos sem sobreposição e gráficos visíveis. S12 exige pytest focado verde; S13 exige `npx tsc --noEmit` sem erros e ESLint sem erros nos arquivos alterados, permitindo apenas exceções preexistentes documentadas com comando e saída. As respostas de versão e histórico exigem `created_by` e `created_by_name` sanitizado, sem email ou metadados técnicos.

## 5. Hints e contexto

**Status: AJUSTADOS.** As dependências agora usam `049_pa_results_foundation.sql`, `050_pa_results_t0.sql`, `051_pa_results_mutations.sql` e `052_pa_results_analysis.sql`. Os hints frontend distinguem paths disponíveis dos sprints anteriores e paths criados no sprint atual; o diretório de histórico deixou de ser listado como existente antes de sua criação. A matriz Playwright e seus viewports estão documentados nos sprints frontend e na validação final.

## 6. Ajustes concluídos

1. **A1 aplicado:** S6/S7 e S12/S13 separados, com rounds reestimados em 4 quando necessário.
2. **A2 aplicado:** timeout/falha de mutação T0 com resultado observável e verificação de rollback integral.
3. **A3 aplicado:** Playwright habilitado com viewports desktop e mobile definidos.
4. **A4 aplicado:** pytest focado, typecheck, ESLint e política objetiva de exceções registrados.
5. **A5 aplicado:** `created_by` e `created_by_name` sanitizado incluídos nos contratos e testes de versão/histórico.
6. **A6 aplicado:** quatro migrations concretas referenciadas em todas as dependências.
7. **A7 aplicado:** hints frontend corrigidos para paths anteriores versus paths criados no sprint corrente.
8. **A8 aplicado:** critérios responsivos e E2E documentados para filtros, tabelas, diálogos e gráficos.

O arquivo de sprints foi alterado e validado como JSON válido, com 13 sprints, 30 features, IDs e índices únicos e nenhuma dependência quebrada.
