# Relatorio de Validacao de Sprints - Gestor

Projeto: Gestor - Painel operacional e funcionalidades gerenciais  
SPEC: `C:\Users\pablo\dev\Oslo\docs\Docs20260703_134553\SPEC20260703_134553.md`  
Plano: `C:\Users\pablo\dev\Oslo\docs\Docs20260703_134553\sprints20260703_134553.json`  
Status geral: ajustes recomendados antes de aprovar.

## S1 - Cobertura das user stories da SPEC
Status: Parcial, sem lacunas criticas de user story, mas com lacunas de detalhamento em requisitos transversais.

Mapeamento:
- US-01 Fila operacional de equipes: coberta por `sprint-005/feat-018` e `sprint-008/feat-029`.
- US-02 Acoes rapidas na prioridade: coberta por `sprint-008/feat-031` e `sprint-008/feat-032`.
- US-03 Filtros operacionais do cockpit: coberta por `sprint-005/feat-018` e `sprint-008/feat-030`.
- US-04 Cadastro manual de equipes: coberta por `sprint-002/feat-006` e `sprint-009/feat-034`.
- US-05 Associacao de medico a equipe principal: coberta por `sprint-001/feat-001`, `sprint-002/feat-007` e `sprint-009/feat-035`.
- US-06 Gestao de equipes dentro da area de usuarios: coberta por `sprint-002/feat-008` e `sprint-009/feat-033` a `feat-036`.
- US-07 Dossie de equipe: coberta por `sprint-005/feat-019` e `sprint-011/feat-041`.
- US-08 Dossie individual de medico: coberta por `sprint-005/feat-019` e `sprint-011/feat-042`.
- US-09 Classificacao explicavel de risco por equipe: coberta por `sprint-005/feat-017`, `sprint-005/feat-018` e `sprint-008/feat-031`.
- US-10 Evidencias por fator de risco: coberta por `sprint-005/feat-017`, `sprint-005/feat-018` e `sprint-008/feat-031`.
- US-11 SLA variavel por criticidade: coberta por `sprint-003/feat-011` e `sprint-010/feat-037`.
- US-12 Criticidade revisavel de duvidas: coberta por `sprint-003/feat-012` e `sprint-010/feat-039`.
- US-13 Recorrencia e agrupamento de duvidas: coberta por `sprint-003/feat-010`, `sprint-003/feat-011` e `sprint-010/feat-038`.
- US-14 Indicadores gerenciais de trilha: coberta por `sprint-005/feat-020` e `sprint-010/feat-040`.
- US-15 Acao a partir de trilha critica: coberta por `sprint-010/feat-040` e `sprint-004/feat-015`.
- US-16 Registro de intervencao educacional: coberta por `sprint-001/feat-002`, `sprint-004/feat-015`, `sprint-008/feat-032` e `sprint-011/feat-043`.
- US-17 Acompanhamento de intervencoes: coberta por `sprint-004/feat-014`, `sprint-004/feat-016` e `sprint-011/feat-043`.
- US-18 Prioridade por exposicao em escala: coberta por `sprint-005/feat-018`, `sprint-005/feat-019`, `sprint-008/feat-030` e `sprint-011/feat-041`/`feat-042`.
- US-19 Sugestao revisavel de intervencao por IA: coberta por `sprint-006/feat-022`, `sprint-006/feat-024` e `sprint-011/feat-044`.
- US-20 Resumo gerencial de padroes: coberta por `sprint-006/feat-023`, `sprint-006/feat-024` e `sprint-011/feat-044`.

Lacunas de cobertura identificadas:
- S1.1: A SPEC exige a estrutura de services `team_service.py`, `manager_cockpit_service.py`, `educational_risk_service.py`, `dossier_service.py`, `educational_intervention_service.py` e `manager_doubt_service.py`. As sprints backend mencionam services apenas nos hints, mas os criterios de aceite nao verificam explicitamente que essa separacao existe nem que os routers foram registrados em `main.py`.
- S1.2: A SPEC exige que todas as rotas novas usem `require_role("manager")`, `get_current_user` e `current_user["hospital_id"]`. Isso aparece em varias sprints, mas nao esta como criterio transversal verificavel em `sprint-005` e `sprint-006` para todos os endpoints ali criados.
- S1.3: A SPEC exige comportamento de 401/403, cache/revalidacao e invalidacao para cockpit, duvidas, trilhas e intervencoes. O frontend cobre parte disso em `sprint-007`, mas as telas finais (`sprint-008`, `sprint-010`, `sprint-011`) nem sempre repetem criterios verificaveis de loading, erro recuperavel, vazio e permissao.

Scope creep:
- Nao identifiquei feature de sprint que contradiga diretamente a SPEC.
- A descricao do projeto no JSON cita "quick wins de UI/copy/encoding/empty states" e "impacto esperado"; isso nao aparece como feature operacional autonoma nas sprints. Como nao virou criterio de aceite, nao considero scope creep, mas tambem nao deve ser cobrado como escopo implementavel.

## S2 - Dependencias e ordem das sprints
Status: Aprovavel com ajustes menores.

Observacoes:
- Todas as dependencias referenciam IDs existentes.
- Backend vem antes do frontend que consome os endpoints.
- `sprint-007` depende de todo o backend, incluindo IA, antes de criar tipos/wrappers/hooks; isso e conservador e nao quebra dependencias.
- `sprint-011` depende de cockpit frontend (`sprint-008`) por causa dos fluxos de IA a partir do cockpit; a ordem e aceitavel.

Risco:
- S2.1: Se a Sprint 5 permanecer grande, ela vira gargalo de varias sprints frontend. Dividir Sprint 5 reduziria risco sem quebrar dependencias.

## S3 - Sizing
Status: Requer ajuste.

Problemas:
- S3.1: `sprint-005` esta grande demais para um Coder em 3 rounds. Ela concentra contratos, cockpit, calculo de risco, dossies de equipe/medico, indicadores de trilhas, sinais de escala, performance e ausencia de N+1. Sao quatro frentes backend de alta complexidade que alimentam varias telas.
- S3.2: `sprint-011` tambem esta grande demais para 3 rounds. Ela mistura duas paginas de dossie, pagina consolidada de intervencoes e fluxos de IA com polling/rascunho revisavel.

Sugestao de ajuste:
- Dividir `sprint-005` em duas sprints: uma para risco/cockpit/contratos e outra para dossies/indicadores de trilhas/sinais de escala.
- Dividir `sprint-011` em duas sprints: uma para dossies e intervencoes; outra para fluxos de IA revisaveis e integracoes de origem nas telas.

## S4 - Criterios de aceite
Status: Parcial, com alguns criterios vagos ou pouco verificaveis.

Pontos a ajustar:
- S4.1: `sprint-003/feat-012`: "invalida caches gerenciais relacionados quando o projeto ja possuir cache" depende de interpretacao. Melhor exigir verificacao objetiva: se `backend/core/cache.py` for usado nesses fluxos, a mutacao invalida chaves de cockpit, dossies, duvidas e trilhas; se nao houver cache ativo no fluxo, documentar em `SPEC_PROGRESS.md`.
- S4.2: `sprint-006/feat-023`: "texto operacional gerencial" e criterio sem verificacao objetiva. Melhor amarrar a restricoes negativas da SPEC: nao recomendar conduta clinica, diagnostico, tratamento, decisao de plantao, mutacao ou mensagem a medico.
- S4.3: `sprint-007/feat-026`: "tratamento consistente de 401 e 403" e vago. Melhor exigir que os wrappers propaguem/normalizem 401 e 403 conforme o padrao existente do `frontend/lib/api/client.ts`.
- S4.4: `sprint-011/feat-044`: "quando houver contexto suficiente" e vago. Melhor enumerar os contextos minimos por origem: equipe para cockpit/team_dossier, medico + equipe para doctor_dossier, duvida ou trilha quando IDs correspondentes existirem.

## S5 - Hints e contexto para o Coder
Status: Bom, com ajustes recomendados.

Pontos positivos:
- As sprints referenciam arquivos existentes e `SPEC_PROGRESS.md`.
- Hints preservam restricoes importantes: multi-tenant, sem `hospital_id` do corpo, Pydantic v2, idempotencia e auditoria.

Pontos a ajustar:
- S5.1: Sprints backend devem explicitar nos hints ou criterios que novos routers precisam ser registrados em `backend/main.py`.
- S5.2: Sprints de dossie/cockpit deveriam citar os service files especificados na SPEC como contratos de organizacao, nao apenas `backend/services/`.
- S5.3: Sprints frontend devem citar os estados de UI da SPEC nas features finais, nao apenas na sprint base.

## S6 - Recomendacao de alteracoes no plano
Status: Aguardando decisao do usuario.

Alteracoes recomendadas antes de editar o JSON:
- A1: Adicionar criterio transversal nas sprints backend 2 a 6: endpoints novos usam `require_role("manager")`, derivam `hospital_id` de `current_user`, validam tenancy antes de mutacao/leitura com service role quando aplicavel e registram router em `backend/main.py`.
- A2: Dividir `sprint-005` em duas sprints menores: `Backend de Risco e Cockpit` e `Backend de Dossies, Trilhas e Escala`.
- A3: Dividir `sprint-011` em duas sprints menores: `Frontend de Dossies e Intervencoes` e `Frontend de IA Gerencial Revisavel`.
- A4: Tornar criterios vagos de cache, 401/403, IA e contexto minimo verificaveis conforme S4.
- A5: Reforcar nas sprints frontend finais os estados de UI exigidos pela SPEC: loading, vazio, erro recuperavel, permissao, dados parciais quando aplicavel e revalidacao apos mutacoes.

## S7 - Decisao atual
Status: Nao aprovado ainda.

Motivo:
- O plano cobre as user stories principais, mas deve ser ajustado por sizing e criterios verificaveis antes da aprovacao.
