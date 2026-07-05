# Validação do Plano de Sprints - Integração funcionalidades faltantes painel gestor

Data: 2026-07-02

## Status geral

Status: validado após ajustes aplicados no plano de sprints.

O plano cobre a maior parte da SPEC e está alinhado com a decisão arquitetural principal: não criar backend, migrations, tabelas, policies, services ou integrações novas. A decomposição em 6 sprints é coerente com as dependências funcionais. Porém, há lacunas verificáveis em estados/copy do Painel de Escala IA, auth/role nas rotas gerenciais, aderência visual mínima e rastreabilidade de segurança que devem ser incorporadas ao `sprints20260702_115649.json`.

## S1 - Cobertura SPEC vs Sprints

Status: parcial.

### Mapeamento de user stories

| SPEC | Cobertura no plano | Status |
|---|---|---|
| US-01 Acessar visão operacional semanal | sprint-002 feat-004 | Coberto |
| US-02 Navegar semanas no Painel de Escala IA | sprint-002 feat-005 | Coberto |
| US-03 Ver resumo executivo da semana | sprint-002 feat-006 | Coberto |
| US-04 Identificar pendências e alertas acionáveis | sprint-002 feat-006 | Coberto |
| US-05 Visualizar prévia compacta da grade semanal | sprint-002 feat-007 | Coberto |
| US-06 Consultar IA com contexto operacional mínimo | sprint-002 feat-008 | Coberto |
| US-07 Manter Escala Operacional como fluxo de edição | sprint-004 feat-013/014 | Coberto |
| US-08 Expor funções gerenciais ativas na navegação | sprint-003 feat-009/010 | Coberto |
| US-09 Ajustar títulos contextuais do cabeçalho | sprint-003 feat-012 | Coberto |
| US-10 Diferenciar cards no dashboard gestor | sprint-003 feat-011 | Coberto |
| US-11 Padronizar nomenclatura de trilhas | sprint-005 feat-017 | Coberto |
| US-12 Revisar estados mínimos de trilhas | sprint-005 feat-017 | Coberto |
| US-13 Padronizar área de equipe | sprint-005 feat-018 | Coberto |
| US-14 Garantir estados mínimos da equipe | sprint-005 feat-018 | Coberto |
| US-15 Padronizar Central de Dúvidas | sprint-005 feat-019 | Coberto |
| US-16 Melhorar estados mínimos da Central de Dúvidas | sprint-005 feat-019 | Coberto |
| US-17 Manter trocas pendentes como fluxo próprio | sprint-004 feat-015/016 | Coberto |

### Lacunas críticas de cobertura

1. S1.1 - Copy obrigatória "Assistente de escala temporariamente indisponível." não aparece em nenhum critério de aceite.
   - SPEC: seção 4.8.
   - Ajuste recomendado: adicionar em sprint-002 feat-008 critério para estado de chat indisponível com esse texto.

2. S1.2 - Skeleton do Painel de Escala IA com hierarquia visual preservada não está verificável.
   - SPEC: seção 4.5, skeleton com placeholders para seletor, cards, alertas, grade/lista e chat.
   - Ajuste recomendado: adicionar em sprint-002 feat-005 ou feat-004 critério específico para skeleton/placeholder do Painel de Escala IA.

3. S1.3 - Autorização visual `DashboardLayout requiredRole="manager"`/`ProtectedRoute` não está exigida em critérios das rotas `/manager/schedule`, `/manager/shift-swaps`, `/manager/tracks`, `/manager/users`, `/manager/doubts` e `/manager/dashboard`.
   - SPEC: seções 4.1 e 4.4.
   - Ajuste recomendado: adicionar critérios nas sprints 003, 004 e 005 garantindo que as páginas afetadas preservem proteção gerencial e não enfraqueçam o fluxo de auth.

4. S1.4 - Aderência ao design system existente está apenas implícita e não verificável por sprint.
   - SPEC: seção 4.5, manter paleta, tokens, spacing, componentes base e evitar redesign profundo.
   - Ajuste recomendado: adicionar critério nas sprints 002, 004 e 005 para usar componentes/classes existentes e não introduzir nova paleta ou redesign profundo.

5. S1.5 - Segurança de contexto da IA está bem coberta no frontend, mas a preservação de rate limiting em `/api/rostering/chat` aparece apenas como decisão backend da SPEC e não está rastreada como verificação de não regressão.
   - SPEC: seções 3.3 e 5.2.
   - Ajuste recomendado: adicionar em sprint-006 critério de verificação estática/teste equivalente confirmando que a entrega não altera/bypassa rate limiting do chat nem expõe secrets.

### Scope creep

Não identifiquei features fora da SPEC. A sprint-001 cria/utiliza utilitários frontend e contratos TypeScript, o que é compatível com as seções 4.3 e 4.7. A sprint-006 de testes também é compatível com a seção 6.

## S2 - Dependências

Status: adequado.

1. sprint-001 estabelece tipos, API e cálculo antes das telas.
2. sprint-002 depende de sprint-001 para construir `/manager/rostering`.
3. sprint-003 depende de sprint-002 para não conflitar com a identidade final do Painel de Escala IA.
4. sprint-004 depende das sprints 001-003 para preservar separação entre monitoramento, edição e trocas.
5. sprint-005 depende de tipos/API e navegação.
6. sprint-006 depende de todas as anteriores para testes e verificação.

Não há dependências circulares identificadas.

## S3 - Sizing

Status: aceitável com atenção.

1. sprint-002 é alta complexidade e tem 5 features densas, mas a estimativa de 3 rounds é coerente porque concentra a maior mudança de produto.
2. sprint-003 tem 4 features coesas de navegação/dashboard/header e 2 rounds é realista.
3. sprint-005 agrupa três páginas, mas cada feature é de padronização/estado mínimo; 2 rounds é aceitável.
4. sprint-006 combina testes e verificação final; 2 rounds é aceitável se os testes ficarem focados como a SPEC determina.

Nenhuma sprint tem 10+ features. Nenhuma sprint é trivial a ponto de exigir merge.

## S4 - Critérios de aceite

Status: parcial.

Pontos fortes:
- Critérios usam textos exatos, endpoints, rotas, nomes de funções e restrições de mutabilidade.
- Cálculo dos 21 pares únicos está verificável.
- Ausência de labels proibidos e fluxos inativos está verificável.
- Testes obrigatórios da SPEC foram transferidos para sprint-006.

Problemas:
1. S4.1 - Estado de chat indisponível sem critério.
2. S4.2 - Skeleton/hierarquia do loading do Painel de Escala IA sem critério verificável.
3. S4.3 - Proteção gerencial das rotas além de `/manager/rostering` aparece mais como hint do que como aceite.
4. S4.4 - Design system e ausência de redesign profundo estão em notas gerais, mas não em aceite.
5. S4.5 - Verificação de não regressão de rate limiting do chat não está explicitada.

## S5 - Hints e contexto para Coder

Status: bom.

1. Todas as sprints incluem arquivos existentes relevantes.
2. As interfaces principais estão listadas por sprint.
3. O plano usa `SPEC_PROGRESS.md` como mecanismo de passagem de contexto entre sprints.
4. A separação arquitetural "rostering consulta, schedule edita/publica, shift-swaps aprova/rejeita" está bem documentada.

Ajuste recomendado: nas sprints afetadas pelas lacunas acima, incluir nos hints a referência explícita às seções 4.4, 4.5, 4.8 e 5.2 da SPEC quando os novos critérios forem adicionados.

## Ajustes propostos

1. A1 - Em sprint-002 feat-005, adicionar critério: o skeleton/loading do Painel de Escala IA preserva a hierarquia visual com placeholders para seletor de semana, cards executivos, alertas, grade/lista semanal e bloco de chat.
2. A2 - Em sprint-002 feat-008, adicionar critério: quando o chat estiver indisponível antes de resposta útil, exibir "Assistente de escala temporariamente indisponível.".
3. A3 - Em sprint-003, adicionar critério em feat-009/012 ou nova feature curta: dashboard, navegação e páginas gerenciais afetadas preservam `DashboardLayout requiredRole="manager"`/proteção visual existente.
4. A4 - Em sprint-004, adicionar critérios para `/manager/schedule` e `/manager/shift-swaps` preservarem proteção gerencial e aderirem ao design system existente sem nova paleta/redesign profundo.
5. A5 - Em sprint-005, adicionar critérios para `/manager/tracks`, `/manager/users` e `/manager/doubts` preservarem proteção gerencial e aderirem ao design system existente sem nova paleta/redesign profundo.
6. A6 - Em sprint-006 feat-022, adicionar critério de verificação de não regressão: entrega não altera/bypassa `check_chat_rate_limit` de `/api/rostering/chat` e não introduz secrets hardcoded.

## Recomendação

Plano ajustado em `sprints20260702_115649.json` com A1-A6. Após os ajustes, a cobertura fica completa e verificável contra a SPEC.

## Alterações aplicadas no plano

Status: concluído.

1. A1 aplicado em sprint-002 feat-005: adicionado critério verificável para skeleton/loading do Painel de Escala IA com placeholders de seletor, cards, alertas, grade/lista semanal e chat.
2. A2 aplicado em sprint-002 feat-008: adicionada copy obrigatória `Assistente de escala temporariamente indisponível.` para estado de indisponibilidade do chat.
3. A3 aplicado em sprint-003 feat-012: adicionada preservação de `DashboardLayout requiredRole="manager"`, `ProtectedRoute` ou proteção equivalente nas páginas gerenciais afetadas.
4. A4 aplicado em sprint-004 feat-013 a feat-016: adicionadas proteção gerencial e aderência ao design system existente para `/manager/schedule` e `/manager/shift-swaps`.
5. A5 aplicado em sprint-005 feat-017 a feat-019: adicionadas proteção gerencial e aderência ao design system existente para `/manager/tracks`, `/manager/users` e `/manager/doubts`.
6. A6 aplicado em sprint-006 feat-022: adicionada verificação de não regressão para `check_chat_rate_limit` de `/api/rostering/chat` e ausência de secrets hardcoded.
7. Hints atualizados nas sprints 002, 003, 004, 005 e 006 com referências explícitas às seções relevantes da SPEC.
