# Validação de Sprints - Oslo - IA Gestor e Limpeza de Fluxos Ativos

## S1 - Cobertura da SPEC
Status: Adequado após ajustes no plano.

### Features cobertas
- US-01 Acesso gerencial ao Assistente IA: coberta por sprint-001/feat-001 e sprint-003/feat-009.
- US-02 Tratamento assíncrono do Assistente IA: coberta por sprint-001/feat-001 e sprint-003/feat-008.
- US-03 Médico não acessa CDSS como produto ativo: coberta por sprint-001/feat-002, sprint-004/feat-010/feat-012 e sprint-005/feat-014.
- US-04 CDSS permanece como infraestrutura gerencial futura: coberta por sprint-001/feat-002 e sprint-003/feat-007.
- US-05 Médico não acessa alertas do Watcher: coberta por sprint-002/feat-004 e sprint-005/feat-015.
- US-06 Médico não acessa Saúde Ocupacional e Burnout: coberta por sprint-002/feat-005 e sprint-005/feat-015.
- US-07 Fluxos antigos deixam de ser promovidos na navegação: coberta por sprint-004/feat-010.
- US-08 Header não apresenta módulos fora do fluxo ativo: coberta por sprint-003/feat-009 e sprint-004/feat-011.
- US-09 Banner de saúde do sistema não promove burnout como tarefa ativa: coberta por sprint-004/feat-013.
- US-10 Dashboard e realtime não promovem burnout, Watcher ou CDSS médico: coberta por sprint-004/feat-012/feat-013.
- US-11 Watcher deixa de executar automaticamente no Celery Beat: coberta por sprint-001/feat-003.
- US-12 Cron operacional de Occupational deixa de ser rotina ativa de deploy: coberta por sprint-001/feat-003.
- US-13 Contratos frontend/backend refletem fluxo assíncrono: coberta por sprint-001/feat-001/feat-002 e sprint-003/feat-007/feat-008.
- US-14 Cobertura mínima de regressão para bloqueio por papel: coberta parcialmente por sprint-002/feat-006 e sprint-005/feat-016.

### Lacunas críticas
- L1: Resolvida em sprint-003/feat-007 com critério explícito para `AlertSeverity` refletir `info | warning | critical`, sem valores legados `high | medium | low` para Watcher.
- L2: Resolvida em sprint-005/feat-016 com critério explícito para documentar evidência de que `AIAssistantButton` não aparece para usuário `doctor`.
- L3: Resolvida em sprint-005/feat-016 com critérios explícitos para `flake8` backend e `eslint --fix` frontend nos arquivos alterados.
- L4: Resolvida em sprint-001/feat-002 com critério explícito para `GET /api/cdss/tasks/{task_id}` retornar HTTP 404 para `task_id` inexistente.
- L5: Resolvida em sprint-001/feat-002 com critério explícito para preservar rate limit de `POST /api/cdss/ask` em 10 perguntas por minuto por usuário.

### Scope creep
- SC1: Resolvido. A descrição do projeto foi ajustada para deixar claro que Simulações Críticas e Dashboard de Qualidade não devem ser promovidos nos fluxos ativos agora, sem tratá-los como entrega positiva.

## S2 - Dependências e ordem
Status: Adequado com observação.

- sprint-001 antes de sprint-003 respeita dependência backend antes de frontend consumir contratos assíncronos.
- sprint-002 antes de sprint-004/sprint-005 respeita dependência de bloqueio backend antes de limpeza visual final.
- sprint-004 depois de sprint-003 evita conflito com renderização do botão de IA e contratos frontend.
- sprint-005 como validação final depende corretamente de todas as anteriores.
- Não há dependência circular.
- Observação: sprint-005 concentra neutralização de rotas e validação final. Isso é aceitável, mas a correção de `AlertSeverity` deveria acontecer antes ou junto da sprint-003/005 com critério explícito, pois é contrato TypeScript e pode afetar typecheck.

## S3 - Sizing
Status: Adequado.

- sprint-001 tem 3 features backend médias e estimativa de 2 rounds, realista para um Coder.
- sprint-002 tem 3 features backend/testes médias e estimativa de 2 rounds, realista.
- sprint-003 tem 3 features frontend de contrato/IA e estimativa de 2 rounds, realista.
- sprint-004 tem 4 features de limpeza visual/realtime, mas coesas e verificáveis, estimativa de 2 rounds aceitável.
- sprint-005 tem 3 features de neutralização/validação final, estimativa de 2 rounds aceitável.
- Nenhuma sprint tem 10+ features. Nenhuma sprint é trivial a ponto de exigir merge.

## S4 - Critérios de aceite
Status: Adequado após ajustes no plano.

- A maior parte dos critérios é verificável por código, testes ou busca textual.
- C1 resolvido: há critério verificável para `AlertSeverity` com `info | warning | critical`.
- C2 resolvido: há critérios verificáveis para lint backend e frontend dos arquivos alterados.
- C3 resolvido: há critério verificável para rate limit de CDSS `ask` em 10 perguntas por minuto por usuário.
- C4 resolvido: há critério verificável para 404 em `GET /api/cdss/tasks/{task_id}` inexistente.
- C5 resolvido: há critério específico para evidência de ausência de `AIAssistantButton` para `doctor`.

## S5 - Hints e contexto
Status: Adequado com pequenos ajustes.

- Hints trazem paths principais de backend, frontend, hooks, API clients, middleware e testes.
- Hints das sprints posteriores referenciam arquivos criados/alterados em sprints anteriores, como `backend/tests/test_role_restrictions.py`.
- Interfaces principais estão listadas: `require_role("manager")`, `get_db`, `fetchApi`, `useAuth`, `ProtectedRoute`, APIs e tipos.
- Notas arquiteturais importantes estão documentadas: sem migrations, sem novos roles/policies, hospital_id da sessão, não usar middleware frontend como autorização por papel, não expor chaves no frontend.
- Ajuste recomendado: mover `AlertSeverity` de hint para critério de aceite na sprint-003 ou sprint-005.

## S6 - Ajustes recomendados antes de aprovação
Status: Concluído.

1. Concluído: sprint-003/feat-007 recebeu critério de aceite para `AlertSeverity` refletir `info | warning | critical`, sem valores legados `high | medium | low` para Watcher.
2. Concluído: sprint-001/feat-002 recebeu critérios para preservar rate limit de `POST /api/cdss/ask` em 10 perguntas por minuto por usuário e retorno 404 para `GET /api/cdss/tasks/{task_id}` inexistente.
3. Concluído: sprint-005/feat-016 recebeu critérios para executar lint backend dos arquivos Python alterados com flake8 e lint frontend dos arquivos TS/TSX alterados com `npx eslint --fix`.
4. Concluído: sprint-005/feat-016 recebeu critério para documentar evidência específica de ausência de `AIAssistantButton` para `doctor`.
5. Concluído: a descrição do projeto foi ajustada para remover a ideia de "preparação para Simulações Críticas/Dashboard de Qualidade" como entrega positiva.

## S7 - Conclusão provisória
Status: Plano ajustado e validado.

O plano agora cobre explicitamente os pontos pendentes da SPEC, mantém ordem de dependências coerente e possui critérios de aceite verificáveis para as lacunas identificadas. Não há lacunas críticas restantes na validação de plano.
