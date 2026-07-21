# Relatorio de validacao do plano de sprints

Projeto: Usabilidade operacional para medicos e gestores  
SPEC: `C:/Users/pablo/OneDrive/Documentos/Oslo/docs/Docs20260718_205328/SPEC20260718_205328.md`  
Plano: `C:/Users/pablo/OneDrive/Documentos/Oslo/docs/Docs20260718_205328/sprints20260718_205328.json`  
Status: **AJUSTES APLICADOS - aguardando aprovacao**

## 1. Cobertura

### 1.1 Mapa geral

| Area da SPEC | Sprints relacionadas | Status |
|---|---|---|
| Seis tabelas novas, constraints, RLS, triggers e modelos Pydantic | S1, S4, S11 | Coberta |
| Criacao, listagem, detalhe, escopo, prazo e arquivamento de campanhas | S2, S3, S6, S8, S11 | Parcial: falta explicitar cursor da listagem |
| Ativacao, atribuicoes, overrides, eventos temporais e prazos tardios | S3, S4, S11 | Coberta, com auditoria detalhada ainda insuficiente |
| Cockpit, filtros, dados parciais e acoes | S5, S7, S11 | Coberta |
| Ciclo completo de intervencoes | S5, S7, S11 | Possivel excesso de escopo; ver 1.3 |
| Conclusao de aulas, proxima aula, escala e resumo de equipes | S4, S6, S9, S11 | Parcial: falta criterio explicito para orientacao apos reprova de pos-teste |
| Home medica, duvidas, troca de plantao e estados por bloco | S6, S9, S10, S11 | Coberta |
| Autenticacao, roles, sessao oficial e protecao de IA | S1, S2, S4, S6, S10, S11 | Parcial: atributos de seguranca do cookie nao estao verificaveis |
| Cache, rate limit, origem, idempotencia e operacao | S2, S3, S4, S5, S6, S11 | Parcial: invalidacao cross-domain e ordem operacional precisam ser explicitas |
| Testes de banco, rotas, frontend e verificacao final | S11 | Coberta em escopo, mas grande demais para um unico sprint |

### 1.2 Lacunas ou coberturas parciais

**L-01 - Listagem de campanhas sem paginacao por cursor (prioridade alta).**  
A SPEC exige em E18 que listagens de campanhas usem cursor e que o resumo traga contagens agregadas. O endpoint e o hook aparecem em S2 feat-004 e S6 feat-020, mas os criterios definem apenas filtros por status/trilha e nao definem `cursor`, `next_cursor`, limite, ordenacao ou replay da pagina seguinte. O cockpit tem cursor explicitamente, mas a listagem de campanhas nao.

**L-02 - Orientacao para pos-teste reprovado (prioridade media).**  
E16 exige que a aula continue pendente e exiba orientacao para tentar novamente. S4 feat-012 cobre a regra de backend e S9 feat-031 impede marcador indevido, mas nao exige a mensagem/estado visual de tentativa novamente.

**L-03 - Auditoria de atribuicoes e limite de lote (prioridade alta).**  
E17 diferencia evento agregado de configuracao e eventos individuais somente para atribuicoes efetivamente criadas/encerradas, com limite operacional para lotes. S2 e S3 exigem auditoria generica, mas nao especificam esses tipos, a granularidade, o limite nem como o resultado parcial deve ser evitado. A cobertura de rollback existe, mas a forma do historico auditavel nao esta fechada.

**L-04 - Invalidacao completa de cache (prioridade alta).**  
E30 exige invalidar campanha, proxima aula, cockpit e home relacionados somente depois de RPC e auditoria confirmadas. S2, S5 e S6 mencionam invalidacao apos sucesso, mas nao mapeiam as chaves cross-domain nem cobrem explicitamente a reconciliacao do TeamService e o impacto na home medica.

**L-05 - Atributos de seguranca da sessao (prioridade media).**  
O checklist da SPEC exige cookie `sl_academy_session` criptografado, `HttpOnly`, `Secure` em producao, `SameSite`, expiracao e renovacao. S10 feat-037 valida o nome oficial, logout e ausencia de segredo no frontend, mas nao possui criterio verificavel para os demais atributos. S11 tambem nao os inclui na verificacao operacional.

### 1.3 Possiveis itens fora da SPEC

**SC-01 - S5 feat-018: ciclo completo de intervencao.**  
A SPEC define criacao de intervencao e acoes rastreaveis, e referencia entidades existentes, mas nao define explicitamente os novos contratos para responsavel, `due_date`, execucao, resultado e transicoes de estado. O item pode ser mantido se for uma exigencia deliberada do escopo do projeto, mas precisa ser confirmado ou reduzido ao contrato descrito na SPEC.

**SC-02 - S10 feat-038: auditoria de restricao de IA.**  
A SPEC determina que nao ha novo agente de IA e que a feature e deterministica, mas nao descreve uma entrega nova de auditoria de componentes de IA. O item parece preservacao de uma regra existente e pode permanecer como hardening, desde que seja marcado como verificacao de regressao, nao como feature funcional nova.

## 2. Dependencias

### 2.1 Validacoes positivas

- Os 11 IDs de sprint existem e as 42 features possuem IDs unicos.
- A ordem principal esta coerente: fundacao (S1), configuracao (S2), ativacao/reconciliacao (S3), contratos backend de jornada/cockpit (S4/S5), camada frontend (S6) e telas (S7-S10), testes finais (S11).
- Nao foram encontrados ciclos ou referencias a dependencias inexistentes.
- S7, S8 e S9 dependem dos contratos frontend de S6 e dos modulos backend necessarios.

### 2.2 Ajustes de dependencia

**D-01 - Sessao oficial chega tarde demais.**  
S6-S9 ja implementam chamadas protegidas, redirecionamentos e estados de autenticacao, enquanto a consolidacao de `sl_academy_session` fica em S10. O grafo nao e circular, mas existe risco de retrabalho e de contrato temporario divergente. A base de autenticacao deve ser uma dependencia anterior ou uma entrega explicitamente separada de S10.

**D-02 - Artefatos previstos nao estao declarados como saidas.**  
S2 referencia `supabase/migrations/040_mandatory_campaigns.sql` e `backend/models/mandatory_campaigns.py`, que devem sair de S1. S3 referencia a migration 041, router e service que dependem de S2/S3. S8 referencia clientes/hooks de S6 e S9 referencia `useDoctorHome` de S6. As dependencias numericas estao corretas, mas o campo `existing_files` mistura arquivos existentes com arquivos que serao criados por sprint anterior. Isso deixava a lista de artefatos produzidos pouco clara.

## 3. Sizing

### 3.1 Avaliacao

O plano declara no maximo 3 rounds por sprint. Nao ha sprint trivial; ao contrario, S1-S9 e S11 sao `high` com 3 ou 4 features, e S10 e `medium` com 4 features que cruzam frontend, backend, sessao e IA.

- **S1:** migration de seis tabelas + RLS/triggers + modelos Pydantic; grande para 3 rounds.
- **S2:** router, listagem, escopo, prazo, arquivamento e varias RPCs transacionais; grande para 3 rounds.
- **S3:** ativacao, reconciliacao temporal, overrides e prazos; grande e com alto risco transacional.
- **S4:** conclusao, selecao de aula, escala e resumo de equipes; quatro contratos backend com regras deterministicas diferentes.
- **S5:** cockpit, intervencao e ciclo completo de intervencao; grande, especialmente se SC-01 for mantido.
- **S6:** tipos, clientes, hooks e contrato de autenticacao; quatro camadas frontend compartilhadas.
- **S7-S9:** cada sprint concentra quatro features de UI, estados, acessibilidade e protecao de acesso; nenhum e claramente pequeno.
- **S10:** quatro features de cross-cutting com alteracoes em backend, frontend, env, middleware e navegacao; 2 rounds parecem subdimensionados.
- **S11:** banco/RPC, rotas, frontend, lint, typecheck e hardening em um unico sprint; e o maior risco de execucao.

### 3.2 Ajuste necessario

O plano precisa reduzir o numero de features por sprint ou dividir os sprints de maior risco. A alternativa de apenas aumentar rounds nao esta disponivel enquanto `max_rounds_per_sprint` permanecer em 3. Prioridade de divisao: S1, S2, S3, S5, S6 e S11. S7-S10 tambem precisam de criterio de corte ou de uma separacao explicita entre entrega funcional e hardening.

## 4. Criterios de aceite

### 4.1 Itens verificaveis

A maior parte dos criterios usa endpoints, status, campos, limites, roles e respostas que podem ser testados. Os criterios de isolamento, idempotencia, datas, cursor do cockpit, estados de UI e ausencia de dados financeiros estao bem direcionados.

### 4.2 Criterios fracos ou incompletos

- **S2 feat-007:** "erros mapeaveis para 409" nao define o contrato de erro esperado.
- **S5 feat-016:** "acoes sem evidencia suficiente" nao define qual evidencia habilita cada acao.
- **S5 feat-018:** "resultado minimo conforme o contrato validado" referencia um contrato que nao esta descrito no plano nem na SPEC.
- **S8 feat-029 (resolvido):** o criterio agora exige `assignment_summary` antes e depois do arquivamento e status terminal observavel.
- **S10 feat-035:** "terminologia consistentemente" precisa de uma lista fechada de textos ou busca automatizavel.
- **S11 feat-042:** documentar falhas ambientais e confirmar ausencia de segredos sao resultados de processo; o plano nao define o artefato ou formato que comprova isso.

### 4.3 Conflitos de copy

S7 feat-024 exige exibir "Alto, Medio e Baixo", enquanto E2 da SPEC define o rotulo "Médio". O criterio deve usar a copy oficial da SPEC. O mesmo cuidado deve ser aplicado às mensagens literais da home e da campanha para evitar que a validacao aceite texto sem acentuacao quando a copy aprovada exigir acentuacao.

## 5. Hints e contexto

### 5.1 Pontos positivos

- Os sprints posteriores citam rotas, servicos, hooks, tipos e testes relacionados ao trabalho anterior.
- As notas reforcam hospital scope, RLS, RPC, idempotencia, preservacao de contratos e a regra de nao ordenar dados no frontend.
- S8 e S9 registram corretamente que `trackId` nao e `campaign_id` e que a decisao de aula/escala pertence ao backend.

### 5.2 Gaps nos hints

- S1 nao declara o nome da migration incremental nem a lista de arquivos produzidos, embora S2 dependa de `040_mandatory_campaigns.sql`.
- S2 descreve RPCs, mas nao declara que a migration 041 sera um artefato de saida, embora S3 a referencie.
- S6 implementa `useDoctorHome`, mas esse caminho nao aparece em `existing_files` de S6; ele aparece somente como hint de S9.
- S6 e S9 citam `MyTeamResponse`, mas a SPEC exige o endpoint aditivo `/api/teams/my-team/summary`; o contrato resumido e o caminho exato precisam constar nos `key_interfaces`.
- Nao ha hint centralizado para as chaves de cache de E30 nem para os eventos de auditoria de E17. Esses sao contratos de integracao e nao devem ficar apenas implícitos em notas genericas.

## 6. Ajustes propostos para discussao

1. Completar S2, S6 e S11 com paginação por cursor da listagem de campanhas, `next_cursor`, limite, ordenacao e testes de pagina seguinte.
2. Completar S3, S5 e S11 com a granularidade dos eventos de auditoria, limite operacional de lote e verificacao de rollback sem historico parcial.
3. Completar S2, S3, S5, S6 e S11 com a matriz de invalidacao de cache de E30, incluindo campanha, proxima aula, cockpit e home.
4. Completar S9 com o estado visual e a orientacao para tentar novamente quando o pos-teste for reprovado.
5. Completar S10 e S11 com os atributos verificaveis do cookie oficial e alinhar a copy "Médio" ao texto da SPEC.
6. Confirmar se SC-01 sera mantido como escopo funcional ou reduzido ao contrato existente da SPEC; confirmar se SC-02 sera apenas hardening de regressao.
7. Reestruturar o sizing, prioritariamente dividindo S1, S2, S3, S5, S6 e S11, e declarar artefatos de saida para resolver D-02.
8. Tornar os criterios vagos da secao 4.2 observaveis por resposta, estado, arquivo, teste ou relatorio.

## 7. Decisao

**AJUSTES APLICADOS - aguardando aprovacao.** O plano foi editado conforme os oito ajustes solicitados. A aprovacao ainda depende da confirmacao do usuario.

## 8. Alteracoes aplicadas

1. S3, S12, S16, S21 e S22 agora cobrem cursor, limite, ordenacao estavel e next_cursor na listagem de campanhas, incluindo testes de paginas subsequentes.
2. S5, S6, S7 e S21 explicitam auditoria agregada de configuracao, eventos individuais de atribuicao, limites de lote e rollback sem historico parcial.
3. S5, S7, S8, S10, S12, S13, S21 e S22 registram a invalidacao pos-commit de campanha, proxima aula, cockpit e home.
4. S18 exige orientacao visual para tentar novamente apos reprova de pos-teste.
5. S2 e S21/S22 verificam sl_academy_session, HttpOnly, Secure em producao, SameSite, expiracao, renovacao e logout.
6. S2 antecipa a consolidacao de sl_academy_session para antes das jornadas frontend protegidas. S13-S20 dependem dessa base.
7. S1-S22 reestruturam os sprints superdimensionados em etapas menores, com no maximo dois features funcionais por sprint na maior parte do plano e testes backend/frontend separados.
8. S11 feat-018 e feat-026 foram reduzidos ao contrato existente de intervencao rastreavel a partir do cockpit, sem responsavel, prazo, execucao, resultado ou novo ciclo de estados. S20 feat-038 ficou somente como hardening de regressao da restricao de IA, sem funcionalidade nova.
9. Os hints receberam artefatos de saida, incluindo migrations, endpoints, hooks, contratos resumidos de equipes e testes.

Validacao pos-edicao: JSON valido; 22 sprints; 42 features unicas; nenhuma dependencia ausente ou circular. O plano editado esta em sprints20260718_205328.json.
