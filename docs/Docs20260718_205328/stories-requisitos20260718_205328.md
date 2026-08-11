# Stories e Requisitos

## 1. Contexto e base tecnica

### 1.1 Objetivo da feature

Melhorar a usabilidade operacional da plataforma existente para dois perfis:

- Gestor hospitalar: usar o cockpit gerencial como entrada principal para priorizar risco educacional, evidencias e acao operacional por equipe.
- Medico: usar a home como jornada diaria com proxima escala, equipe e setor, proxima aula obrigatoria, prazo, status de duvidas e acesso a troca de plantao.

A implementacao deve evoluir os modulos atuais de frontend e backend. Nao ha reescrita do projeto nem adocao de uma tecnologia nova.

### 1.2 Arquitetura existente relevante

- O cockpit e exposto por `GET /api/manager/cockpit` em `backend/api/routes/manager.py`, com `ManagerCockpitResponse` em `backend/models/manager.py` e calculos em `backend/services/educational_risk_service.py` e `backend/services/manager_cockpit_service.py`.
- A tela gerencial esta em `frontend/app/manager/cockpit/page.tsx`. Ela ja usa `useManagerCockpit`, SWR, filtros por risco/equipe/trilha/duvida/exposicao em escala, cards por equipe, evidencias, estados de carregamento/erro/vazio e criacao de intervencao.
- `frontend/app/manager/dashboard/page.tsx` ainda calcula localmente indicadores financeiros, `Economia Projetada`, retencao/glosas e `Correlacao de ROI`. Essa tela e a origem da remocao da narrativa financeira da jornada principal.
- A home medica atual esta em `frontend/app/dashboard/page.tsx`. Ela ja consulta `scheduleApi.getMyShifts()` e calcula progresso, media de testes e prioridade de escala com chamadas de aulas e tentativas.
- `GET /api/schedule/my-shifts`, implementado em `backend/api/routes/schedule.py`, retorna os plantao publicados da semana corrente do medico autenticado.
- `GET /api/teams/my-team`, implementado em `backend/api/routes/teams.py` e servido por `TeamService`, retorna todas as equipes do medico, setor, papel, membros e escalas do dia. A home atual ainda nao consome esse contrato.
- `GET /api/doubts`, implementado em `backend/api/routes/doubts.py`, permite ao medico consultar as proprias duvidas com status `pending` ou `answered`. A home atual ainda nao consome esse contrato.
- `frontend/app/shifts/swap/page.tsx` e a navegacao medica ja disponibilizam `/shifts/swap`.
- O CRUD de trilhas esta em `backend/api/routes/tracks.py`, `backend/models/tracks.py`, `frontend/lib/api/tracks.ts` e `frontend/app/manager/tracks/page.tsx`. Os contratos atuais de `Track` e `Lesson` nao possuem obrigatoriedade, prazo, abrangencia ou ativacao de campanha.
- As aulas do gestor sao administradas por `frontend/app/manager/tracks/[trackId]/lessons/LessonManagementClient.tsx` e ordenadas por `position` no backend.
- `micro_learning_tasks` possui `due_date`, mas o contrato e o fluxo de `MicroLearningTask` nao estao conectados diretamente ao conjunto de trilhas e aulas usado pela home. Nao deve ser tratado como substituto automatico do novo contrato de campanha obrigatoria.
- O banco e Supabase PostgreSQL com migrations em `supabase/migrations`. A migration `010_hospital_features.sql` ja possui `tracks.required_score` e `schedules.required_track_id` para credentialing de escala. Essa regra de credentialing e diferente do prazo educacional da campanha e nao deve ser confundida com ele.
- O isolamento por hospital deve continuar usando `hospital_id`, a sessao existente, `get_current_user` ou `require_role` e as politicas RLS. A migration `039_managerial_database_foundation.sql` ja sustenta setores, equipes, atribuicoes historicas e sinais operacionais de escala.
- Os testes existentes relevantes incluem `frontend/__tests__/app/manager/cockpit.test.tsx`, `backend/tests/test_risk_rules.py`, `backend/tests/test_manager_authorization.py`, `backend/tests/test_tracks_routes.py`, `backend/tests/test_my_team_contracts.py` e `backend/tests/test_schedule_routes.py`.

### 1.3 Escopo aprovado

- Cockpit gerencial como entrada principal do gestor.
- Redirecionamento de `/manager/dashboard` para `/manager/cockpit`.
- Remocao da jornada principal de indicadores financeiros genericos, correlacao sintetica, ROI e alegacoes de causalidade.
- Configuracao de trilha obrigatoria por gestor, com prazo fixo, abrangencia por equipe ou setor, excecoes individuais, ativacao explicita, atualizacao dinamica da abrangencia e historico auditavel.
- Home medica organizada em torno de escala, equipes/setores, proxima aula obrigatoria, prazo, duvida pendente e troca de plantao.

### 1.4 Fora de escopo

- Painel financeiro de impacto.
- Novos indicadores de economia, retencao, glosas, ROI ou causalidade.
- Obrigatoriedade padrao para todos os medicos do hospital.
- Campo separado de prioridade para desempatar trilhas.
- Reescrita dos fluxos existentes de escala, duvidas, trocas ou trilhas.
- Notificacoes por email, push ou qualquer canal nao descrito nas notas.

## 2. User Stories

### Dominio A: Entrada e cockpit gerencial

#### US-01 - Entrar diretamente no cockpit

**Como gestor hospitalar, quero acessar o cockpit gerencial como entrada principal, para iniciar a operacao pela fila de risco e acao.**

**Referencias existentes:** `frontend/app/manager/dashboard/page.tsx`, `frontend/app/manager/cockpit/page.tsx`, `frontend/components/DashboardLayout.tsx`.

**Criterios de aceite**

- Ao acessar `/manager/dashboard` com sessao valida de gestor, a aplicacao navega para `/manager/cockpit`.
- A navegacao nao mantem duas telas gerenciais concorrentes: o conteudo financeiro de `frontend/app/manager/dashboard/page.tsx` nao e exibido nessa jornada.
- O acesso direto a `/manager/cockpit` continua protegido por `DashboardLayout` com `requiredRole="manager"`.
- Um usuario medico nao consegue usar o redirecionamento como forma de acessar dados gerenciais.

#### US-02 - Priorizar equipes por risco explicavel

**Como gestor hospitalar, quero ver uma fila operacional agrupada por equipe, com nivel de risco, contadores, evidencias e acoes, para decidir onde atuar primeiro.**

**Referencias existentes:** `GET /api/manager/cockpit`, `ManagerCockpitResponse`, `EducationalRiskService`, `frontend/app/manager/cockpit/page.tsx`.

**Criterios de aceite**

- Cada item exibido identifica a equipe e a quantidade de medicos.
- Cada item exibe um nivel entre `Alto`, `Medio` e `Baixo`.
- Cada item exibe os contadores existentes de duvidas pendentes, duvidas criticas ou SLA estourado, trilhas atrasadas, intervencoes abertas e exposicoes em escala quando retornados pelo contrato.
- Cada fator de risco exibido possui severidade e pelo menos uma evidencia quando essa evidencia existir no payload.
- Quando o backend informar `partial_data`, a tela apresenta o aviso de dados parciais associado a equipe, sem afirmar que o dado esta completo.
- A ausencia de itens exibe um estado vazio verificavel e nao uma lista financeira alternativa.

#### US-03 - Filtrar e atualizar a fila operacional

**Como gestor hospitalar, quero filtrar o cockpit por risco, equipe, trilha, status de duvida e exposicao em escala, para reduzir a fila ao recorte operacional que preciso tratar.**

**Referencias existentes:** `ManagerCockpitFilters`, `frontend/app/manager/cockpit/page.tsx`, `frontend/lib/hooks/useManagerData.ts`.

**Criterios de aceite**

- A tela permite selecionar nivel de risco, equipe, status de duvida e exposicao em escala.
- A tela permite informar o identificador da trilha conforme o contrato atual do filtro `track_id`.
- A combinacao selecionada e enviada ao `GET /api/manager/cockpit` sem remover filtros ja aplicados.
- Limpar filtros volta todos os cinco filtros para nulo ou vazio, invalida o cache SWR do cockpit e recarrega a fila.
- O gestor pode atualizar os dados manualmente, com estado de carregamento durante a requisicao e estado recuperavel de erro quando a requisicao falhar.

#### US-04 - Agir a partir do risco identificado

**Como gestor hospitalar, quero abrir o modulo operacional relacionado ou criar uma intervencao a partir de um fator de risco, para transformar evidencia em acao rastreavel.**

**Referencias existentes:** acoes `ManagerCockpitAction`, `QuickActionBar` em `frontend/app/manager/cockpit/page.tsx`, `backend/api/routes/manager.py` e `EducationalInterventionService`.

**Criterios de aceite**

- O card da equipe oferece links para equipe, duvidas, trilhas, escala e intervencoes conforme as acoes retornadas ou os destinos ja existentes.
- A criacao iniciada no cockpit preenche a equipe e, quando aplicavel, o fator de risco de origem.
- O gestor precisa informar titulo antes de criar a intervencao.
- A criacao atualiza o cockpit e a lista de intervencoes sem exigir recarregamento manual da pagina.
- O fluxo preserva o uso de `Idempotency-Key` exigido por `POST /api/manager/interventions`.

#### US-05 - Remover alegacoes financeiras da jornada principal

**Como gestor hospitalar, quero receber informacao operacional baseada em risco, evidencia e acao, para nao interpretar indicadores financeiros genericos como prova de ROI ou causalidade.**

**Referencias existentes:** `frontend/app/manager/dashboard/page.tsx` e `frontend/app/manager/cockpit/page.tsx`.

**Criterios de aceite**

- A jornada iniciada por `/manager/dashboard` nao exibe `ROI do Engajamento`, `Economia Projetada`, `Correlacao de ROI`, retencao, glosas ou impacto financeiro.
- O cockpit nao calcula nem exibe um valor financeiro para justificar um nivel de risco ou uma acao.
- O contrato de indicadores financeiros existente nao e ampliado para suportar esta feature.
- O painel financeiro de impacto nao e criado nem incorporado ao cockpit nesta entrega.

### Dominio B: Campanhas de trilhas obrigatorias

#### US-06 - Configurar uma trilha obrigatoria

**Como gestor hospitalar, quero configurar uma trilha como obrigatoria para uma abrangencia definida, com prazo fixo, para orientar a conclusao de um treinamento operacional.**

**Referencias existentes:** `backend/api/routes/tracks.py`, `backend/models/tracks.py`, `frontend/app/manager/tracks/page.tsx`, `LessonManagementClient.tsx`, `supabase/migrations/001_init_schema.sql`.

**Criterios de aceite**

- O gestor pode definir que a trilha participa de uma campanha obrigatoria e informar uma data fixa de prazo.
- A data fixa e armazenada como data de calendario e nao como texto livre.
- A abrangencia pode ser definida por equipe ou setor.
- O gestor pode incluir ou excluir medicos individualmente em uma abrangencia por equipe ou setor.
- Quando houver exclusao individual e abrangencia por equipe ou setor para o mesmo medico, a exclusao individual prevalece.
- A trilha nao e atribuida automaticamente a todos os medicos do hospital quando nenhuma abrangencia foi definida.
- Uma trilha sem campanha obrigatoria continua disponivel segundo o comportamento atual do catalogo e nao aparece como pendencia obrigatoria na home.

#### US-07 - Ativar a campanha explicitamente

**Como gestor hospitalar, quero confirmar a ativacao depois de configurar abrangencia e prazo, para controlar quando a campanha passa a gerar pendencias.**

**Referencias existentes:** CRUD de trilhas em `backend/api/routes/tracks.py`, modelos Pydantic em `backend/models/tracks.py`, atribuicoes em `backend/services/team_service.py`.

**Criterios de aceite**

- A campanha so passa a ser considerada ativa depois da confirmacao explicita da acao `Ativar`.
- A confirmacao registra o instante de ativacao usado no calculo de ingressantes tardios.
- A ativacao materializa as atribuicoes elegiveis da campanha e registra `entered_scope_at` para cada medico, limitado ao instante de ativacao quando a entrada na abrangencia ocorreu antes dela.
- Nao e criada uma segunda regra de publicacao ou vigencia para substituir o significado atual de trilha ativa como registro com `deleted_at IS NULL`.
- Uma campanha nao pode ser ativada sem abrangencia e prazo fixo validos.
- A resposta de ativacao informa o estado persistido e a data de ativacao para que a tela possa atualizar o resumo da configuracao.

#### US-08 - Alterar prazo sem reabrir conclusoes

**Como gestor hospitalar, quero alterar a data fixa de uma campanha, para corrigir seu calendario sem transformar conclusoes existentes em pendencias.**

**Referencias existentes:** `backend/api/routes/tracks.py`, `backend/services/audit_logger.py`, `supabase/migrations/031_immutable_audit_logs.sql`.

**Criterios de aceite**

- O gestor pode alterar a data fixa depois da ativacao.
- A nova data afeta somente medicos abrangidos que ainda nao concluiram a aula obrigatoria aplicavel.
- O contrato versiona `original_due_date`, `current_due_date` e `individual_due_date` quando aplicavel.
- A alteracao do prazo atual nao modifica `original_due_date` nem os prazos individuais ja calculados para ingressantes tardios.
- A alteracao nao apaga nem modifica o historico de atribuicoes ou conclusoes.
- Cada alteracao registra prazo anterior, prazo novo, ator, hospital, trilha e instante da alteracao.
- A tela informa a data atualmente vigente depois da gravacao.

#### US-09 - Atualizar abrangencia e preservar historico

**Como gestor hospitalar, quero que a abrangencia por equipe ou setor acompanhe entradas e saidas de medicos, para manter a campanha atualizada sem perder o historico.**

**Referencias existentes:** `backend/services/team_service.py`, `backend/models/teams.py`, `supabase/migrations/039_managerial_database_foundation.sql`.

**Criterios de aceite**

- Enquanto a campanha estiver ativa, cada evento de entrada em uma equipe ou setor abrangido materializa uma nova atribuicao elegivel e registra `entered_scope_at` como o instante do evento, limitado ao instante de ativacao quando aplicavel.
- Cada evento de saida inativa a atribuicao vigente, sem apagar atribuicoes, prazos ou conclusoes anteriores.
- O retorno a uma equipe ou setor abrangido cria uma nova entrada elegivel e um novo prazo individual, preservando as entradas anteriores.
- Eventos ocorridos no mesmo dia sao processados em ordem temporal.
- Inclusoes individuais podem complementar a selecao por equipe ou setor sem alterar o historico das demais atribuicoes.
- Exclusoes individuais prevalecem sobre a abrangencia por equipe ou setor, sem apagar atribuicoes, prazos ou conclusoes anteriores.
- O sistema nao cria atribuicao retroativa para um medico que nao estava abrangido no momento aplicavel.
- Todas as leituras e escritas permanecem limitadas ao `hospital_id` da sessao do gestor.

#### US-10 - Calcular prazo de ingressante tardio

**Como gestor hospitalar, quero que um medico que entre na abrangencia depois do prazo fixo receba um prazo individual equivalente, para evitar uma pendencia retroativa.**

**Referencias existentes:** nova regra integrada ao dominio de trilhas, com persistencia em migration Supabase e exposicao nos contratos de `backend/models/tracks.py` e `frontend/types/index.ts`.

**Criterios de aceite**

- Para um medico que entra depois do prazo fixo original, o prazo individual e calculado usando o mesmo intervalo em dias entre a ativacao da campanha e a data fixa original.
- O intervalo e contado a partir da data de entrada na abrangencia.
- O prazo individual sempre usa a duracao original entre ativacao e prazo original, mesmo que o prazo atual da campanha tenha sido alterado.
- A formula e deterministica para as mesmas datas de ativacao, prazo original e entrada.
- A data fixa continua sendo a referencia para medicos que ja estavam abrangidos quando foi definida.
- O prazo individual nao altera a data fixa global nem a data de conclusao de outro medico.

### Dominio C: Jornada diaria do medico

#### US-11 - Ver a proxima aula obrigatoria

**Como medico, quero ver na home a proxima aula obrigatoria e seu prazo, para saber qual atividade educacional devo executar em seguida.**

**Referencias existentes:** `frontend/app/dashboard/page.tsx`, `frontend/lib/api/tracks.ts`, `backend/api/routes/tracks.py`, `backend/api/routes/lessons.py`, `Lesson.position`.

**Criterios de aceite**

- A home considera somente campanhas ativas que abrangem o medico autenticado.
- Dentro de cada trilha elegivel, a proxima aula e a primeira aula nao concluida pela ordem crescente de `position`.
- Uma aula e considerada concluida quando possui uma tentativa de pos-teste aprovada pelo `required_score` da trilha.
- Quando a aula nao possui pos-teste, o marcador existente de conclusao da aula e usado.
- Uma tentativa de pos-teste reprovada mantem a aula como pendente.
- Quando houver varias trilhas com aulas nao concluidas, uma pendencia vencida tem precedencia sobre qualquer prazo futuro.
- Entre pendencias nao vencidas, a aula exibida pertence a trilha com prazo mais proximo.
- Em empate de prazo, a trilha ativada primeiro tem precedencia.
- Depois que a aula exibida for concluida, a selecao e recalculada globalmente entre todas as trilhas ativas elegiveis.
- A home exibe o titulo da trilha, o titulo da aula, o prazo aplicavel e um acesso para iniciar a aula.

#### US-12 - Ver escala, equipe e setor do dia

**Como medico, quero ver minha proxima escala e todas as equipes e setores associados, para organizar o meu dia antes de iniciar o estudo.**

**Referencias existentes:** `frontend/app/dashboard/page.tsx`, `frontend/lib/api/schedule.ts`, `frontend/lib/api/teams.ts`, `backend/api/routes/schedule.py`, `backend/api/routes/teams.py`.

**Criterios de aceite**

- O backend usa os plantao publicados retornados por `/api/schedule/my-shifts` para definir a proxima ocorrencia por data e pela ordem canonica de turnos do dominio, excluindo turnos ja iniciados.
- O frontend exibe a decisao de proxima escala retornada pelo backend e nao realiza desempate por conta propria.
- Quando houver escala, o resumo inclui data, turno, equipe e setor quando esses dados existirem no contrato normalizado de `ScheduleSlot`.
- A home usa `/api/teams/my-team` para mostrar todas as equipes associadas ao medico, e nao somente a equipe primaria.
- Cada associacao exibe setor quando existir e o papel do medico quando retornado.
- Quando nao houver equipe ou setor associado, a home informa explicitamente que a associacao ainda nao foi definida.
- Quando nao houver escala futura na semana retornada, a home informa essa situacao sem remover o acesso a troca de plantao.

#### US-13 - Acompanhar a duvida pendente mais recente

**Como medico, quero ver o status da minha duvida mais recente que ainda esta pendente, para saber se aguardo resposta ou consulto o historico completo.**

**Referencias existentes:** `frontend/app/dashboard/page.tsx`, `frontend/app/doubts/page.tsx`, `frontend/lib/api/doubt.ts`, `backend/api/routes/doubts.py`.

**Criterios de aceite**

- A home consulta somente as duvidas do medico autenticado por meio do contrato existente de `/api/doubts`.
- Entre as duvidas com status `pending`, a exibida e a mais recente por `created_at`.
- O resumo exibe o status pendente e um acesso para a lista completa de duvidas.
- Quando nao houver duvida pendente, a home exibe a mensagem de que nao existem duvidas aguardando resposta.
- Uma duvida com status `answered` nao aparece como pendencia.

#### US-14 - Acessar troca de plantao a partir da home

**Como medico, quero acessar a troca de plantao a partir da home, para resolver uma necessidade de escala sem procurar o modulo no menu.**

**Referencias existentes:** `frontend/app/shifts/swap/page.tsx`, navegacao medica em `frontend/components/Sidebar.tsx` e `frontend/components/DashboardLayout.tsx`.

**Criterios de aceite**

- A home exibe um acesso para `/shifts/swap` independentemente de haver ou nao plantao futuro.
- O acesso preserva a protecao de perfil medico ja aplicada ao modulo de troca.
- O estado sem escala nao oculta nem desabilita o acesso a troca.

## 3. Requisitos Funcionais

### Grupo A: Cockpit e entrada gerencial

#### RF-01 - Redirecionamento gerencial

**Descricao:** `/manager/dashboard` deve redirecionar gestores para `/manager/cockpit` antes de apresentar a tela executiva atual.

**Integracao:** substituir a renderizacao efetiva de `frontend/app/manager/dashboard/page.tsx` por redirecionamento compatível com App Router, mantendo `frontend/app/manager/cockpit/page.tsx` como tela principal.

**Stories relacionadas:** US-01, US-05.

#### RF-02 - Contrato hospital-scoped do cockpit

**Descricao:** o cockpit deve continuar sendo servido por `GET /api/manager/cockpit`, filtrando sempre pelo `hospital_id` do usuario atual e retornando `ManagerCockpitResponse`.

**Integracao:** manter `require_role("manager")` em `backend/api/routes/manager.py`, `ManagerCockpitFilters` e os calculos centralizados em `EducationalRiskService`.

**Stories relacionadas:** US-02, US-03.

#### RF-03 - Fila operacional por equipe

**Descricao:** cada item do cockpit deve retornar equipe, nivel de risco, fatores com evidencias, contadores, acoes e informacao de dados parciais.

**Integracao:** usar os campos existentes de `ManagerCockpitItem`, `ManagerRiskCounters`, `RiskFactor` e `RiskEvidence` em `backend/models/manager.py` e os componentes `TeamRiskCard` e `RiskFactorList` em `frontend/app/manager/cockpit/page.tsx`.

**Stories relacionadas:** US-02.

#### RF-04 - Filtros operacionais

**Descricao:** suportar filtros por `risk_level`, `team_id`, `track_id`, `doubt_status` e `has_schedule_exposure`, com limpeza e nova consulta.

**Integracao:** preservar o mapeamento de `FilterBar`, `useManagerCockpit` e `frontend/lib/api/cockpit.ts` para os parametros do backend.

**Stories relacionadas:** US-03.

#### RF-05 - Acoes vinculadas a modulos existentes

**Descricao:** as acoes do card devem abrir equipes, duvidas, trilhas, escala e intervencoes nos caminhos existentes e permitir iniciar intervencao a partir de fator ou equipe.

**Integracao:** reutilizar `ManagerCockpitAction`, `QuickActionBar`, `useInterventions`, `EducationalInterventionService` e `POST /api/manager/interventions`.

**Stories relacionadas:** US-04.

#### RF-06 - Retirada de indicadores financeiros da entrada

**Descricao:** a jornada gerencial desta feature nao deve renderizar nem calcular os indicadores financeiros e as alegacoes de ROI presentes no dashboard atual.

**Integracao:** o codigo de indicadores financeiros pode permanecer fora da jornada, mas nao pode ser carregado ou exibido como parte do redirecionamento para o cockpit.

**Stories relacionadas:** US-01, US-05.

### Grupo B: Modelo e gestao de campanha obrigatoria

#### RF-07 - Metadados de obrigatoriedade da trilha

**Descricao:** adicionar ao dominio de trilhas os dados necessarios para representar campanha obrigatoria, prazo original, prazo atual, abrangencia, instante de ativacao, `entered_scope_at`, prazo individual por medico e historico de alteracoes, sem remover os campos atuais de titulo, descricao, `created_at` e `deleted_at`. `required_score` existe no banco para credentialing, deve ser usado pelo backend na regra de conclusao da campanha e nao deve ser presumido como campo ja presente no contrato Pydantic de `Track`.

**Integracao:** atualizar `backend/models/tracks.py`, `backend/api/routes/tracks.py`, `frontend/types/index.ts`, `frontend/lib/api/tracks.ts` e migrations em `supabase/migrations`. O contrato deve continuar compatível com `Track`, `TrackWithLessons` e `Lesson`.

**Stories relacionadas:** US-06, US-07, US-08, US-09, US-10, US-11.

#### RF-08 - Configuracao de abrangencia

**Descricao:** permitir ao gestor configurar a abrangencia por equipe ou setor e incluir ou excluir medicos individualmente. Exclusoes individuais prevalecem sobre a abrangencia por equipe ou setor.

**Integracao:** reutilizar `hospital_teams`, `hospital_sectors`, `doctor_team_assignments`, `TeamService` e os contratos de equipe existentes. A configuracao deve validar que todas as referencias pertencem ao hospital do gestor.

**Stories relacionadas:** US-06, US-09.

#### RF-09 - Validacao de prazo e ativacao

**Descricao:** exigir prazo fixo e abrangencia antes de permitir `Ativar`, registrar a data/hora da confirmacao e tornar a campanha elegivel somente depois dessa confirmacao.

**Integracao:** criar um fluxo no dominio de trilhas com autorizacao de gestor, usando o mesmo padrao de validacao de origem, sessao e auditoria empregado nas rotas administrativas existentes.

**Stories relacionadas:** US-06, US-07.

#### RF-10 - Atualizacao de prazo para pendentes

**Descricao:** permitir alterar o `current_due_date` de uma campanha ativa e recalcular apenas os prazos de medicos ja abrangidos que ainda nao concluiram a aula aplicavel. O `original_due_date` e os prazos individuais de ingressantes tardios permanecem versionados.

**Integracao:** preservar registros de conclusao e atribuicao. A escrita deve invalidar caches de trilhas e da home medica conforme os padroes de `invalidate_cache` e SWR existentes.

**Stories relacionadas:** US-08.

#### RF-11 - Abrangencia dinamica

**Descricao:** materializar atribuicoes da campanha na ativacao e em cada evento de entrada ou saida de medicos nas equipes ou setores abrangidos enquanto a campanha estiver ativa. Entradas registram `entered_scope_at`; saidas inativam a atribuicao sem apagar historico, e retornos criam nova entrada elegivel.

**Integracao:** integrar a materializacao da abrangencia com `TeamService` e `doctor_team_assignments`, usando os instantes temporais dos eventos, processando eventos do mesmo dia em ordem temporal e sem duplicar a regra de associacao primaria existente.

**Stories relacionadas:** US-09.

#### RF-12 - Regra de ingressante tardio

**Descricao:** para entrada posterior ao prazo fixo original, calcular prazo individual como `data_de_entrada + (original_due_date - data_de_ativacao)` em dias de calendario. A formula usa a duracao original mesmo depois de alteracoes em `current_due_date`.

**Integracao:** persistir a data de ativacao e o prazo fixo original usados no calculo. Nao substituir essa regra por `micro_learning_tasks.due_date` nem por `schedules.required_track_id`.

**Stories relacionadas:** US-10.

#### RF-13 - Historico auditavel

**Descricao:** registrar ativacao, alteracao de prazo, alteracao de abrangencia e atribuicao individual com ator, hospital, trilha, valores anterior e novo quando aplicavel e timestamp.

**Integracao:** usar `backend/services/audit_logger.py` e as tabelas de auditoria existentes, incluindo a estrutura imutavel quando o evento representar alteracao de configuracao.

**Stories relacionadas:** US-08, US-09, US-10.

#### RF-14 - Preservacao de historico educacional

**Descricao:** alteracoes de abrangencia ou prazo nao podem apagar atribuicoes, conclusoes ou evidencias educacionais ja existentes.

**Integracao:** usar novos registros de atribuicao ou versionamento de prazo, em vez de sobrescrever historico de conclusao em `test_attempts`, progresso de video ou registros equivalentes.

**Stories relacionadas:** US-08, US-09, US-10.

### Grupo C: Home medica e selecao da proxima acao

#### RF-15 - Composicao da home diaria

**Descricao:** reorganizar `frontend/app/dashboard/page.tsx` para apresentar, na mesma jornada, proxima escala, equipes/setores, proxima aula obrigatoria, duvida pendente e troca de plantao.

**Integracao:** manter `DashboardLayout`, `useAuth`, `scheduleApi`, `teamsApi`, `doubtApi`, `trackApi` e `lessonApi`, substituindo chamadas ou blocos apenas quando necessario para a nova composicao.

**Stories relacionadas:** US-11, US-12, US-13, US-14.

#### RF-16 - Proxima escala publicada

**Descricao:** consultar `/api/schedule/my-shifts`, considerar somente os plantao publicados retornados pelo endpoint e definir no backend a proxima ocorrencia por `slot_date`, ordem canonica de turnos e exclusao de turnos ja iniciados.

**Integracao:** reutilizar `scheduleApi.getMyShifts()` e `ScheduleSlot` em `frontend/lib/api/schedule.ts` e `frontend/types/index.ts`. O frontend nao deve ordenar ou desempatar a proxima escala.

**Stories relacionadas:** US-12.

#### RF-17 - Equipes e setores associados

**Descricao:** consultar `/api/teams/my-team` e mostrar todas as equipes retornadas, setor e papel em formato resumido. A proxima escala exibida e somente a do proprio medico.

**Integracao:** reutilizar `teamsApi.getMyTeam()`, `MyTeamResponse`, `MyTeamItem` e `MyTeamCard` em `frontend/components/my-team/`, sem exibir membros ou escalas dos demais medicos na home.

**Stories relacionadas:** US-12.

#### RF-18 - Status de duvida

**Descricao:** consultar `/api/doubts`, selecionar a duvida `pending` mais recente e oferecer acesso a `/doubts`.

**Integracao:** reutilizar `doubtApi.getAll('pending')`, respeitando a filtragem de perfil ja aplicada pelo backend para medicos.

**Stories relacionadas:** US-13.

#### RF-19 - Selecao da proxima aula obrigatoria

**Descricao:** entre campanhas ativas que abrangem o medico e possuem aulas nao concluidas segundo a regra de conclusao da US-11, selecionar a primeira aula nao concluida de cada trilha pela ordem `position`; depois aplicar a ordenacao por prazo vencido, prazo mais proximo e ativacao mais antiga.

**Integracao:** criar um servico ou contrato backend hospital-scoped para evitar que a home reproduza regras de atribuicao e conclusao com varias chamadas isoladas. O resultado deve ser consumido pelo frontend por cliente existente ou novo modulo do mesmo padrao.

**Stories relacionadas:** US-10, US-11.

#### RF-20 - Acesso persistente a troca de plantao

**Descricao:** exibir na home um link para `/shifts/swap` com ou sem escala futura.

**Integracao:** reutilizar a rota e os componentes de navegacao existentes, sem criar um novo fluxo de troca.

**Stories relacionadas:** US-12, US-14.

#### RF-21 - Estados de dados da home

**Descricao:** tratar carregamento, erro recuperavel, ausencia de escala, ausencia de equipe/setor, ausencia de campanha aplicavel e ausencia de duvida pendente sem ocultar os demais blocos da jornada.

**Integracao:** seguir o padrao de `AbortController` e degradacao graciosa ja usado em `frontend/app/dashboard/page.tsx` e os estados existentes das telas de equipes e cockpit.

**Stories relacionadas:** US-11, US-12, US-13, US-14.

## 4. Requisitos Nao-Funcionais

### Seguranca e isolamento

#### RNF-01 - Autorizacao por perfil

Toda rota de cockpit, configuracao, ativacao, prazo e abrangencia deve exigir sessao valida e role `manager`. Toda consulta da home deve limitar-se ao medico autenticado. Testes de rota devem comprovar resposta `403` para perfil incompatível.

**Referencias:** `backend/middleware/auth.py`, `backend/api/routes/manager.py`, `backend/api/routes/teams.py`, `backend/api/routes/schedule.py` e `backend/api/routes/doubts.py`.

#### RNF-02 - Isolamento multi-tenant

100% das operacoes de leitura e escrita da feature devem validar `hospital_id` no backend e permanecer cobertas pelas politicas RLS. Uma requisicao autenticada de um hospital nao pode retornar ou alterar equipe, trilha, atribuicao, duvida, escala ou campanha de outro hospital.

**Referencias:** `backend/core/database.py`, `supabase/migrations/039_managerial_database_foundation.sql` e testes de autorizacao/RLS existentes.

#### RNF-03 - Auditoria sem dados sensiveis

Cada mutacao de campanha, incluindo ativacao, alteracao de prazo, alteracao de abrangencia e atribuicao individual, deve registrar ator, recurso, hospital, timestamp e valores necessarios para auditoria, sem registrar token, segredo, texto clinico completo ou dados que nao sejam necessarios para identificar a mudanca. Se o registro de auditoria falhar, a mutacao deve falhar e nao pode ser reportada como concluida.

**Referencias:** `backend/services/audit_logger.py`, `backend/utils/audit_logger.py` e `supabase/migrations/031_immutable_audit_logs.sql`.

### Performance e escalabilidade

#### RNF-04 - Consultas consolidadas

O carregamento do cockpit e a resolucao da proxima aula devem evitar consultas isoladas por medico, equipe, trilha ou aula, usando consultas ou servicos consolidados para o escopo da requisicao.

**Referencias:** `backend/tests/test_risk_rules.py`, especialmente os testes de snapshot e N+1.

#### RNF-05 - Invalidacao coerente

Alteracoes de campanha, prazo, abrangencia ou conclusao devem invalidar os dados que alimentam a proxima aula da home e a fila gerencial, evitando manter uma pendencia antiga apos uma escrita confirmada.

**Referencias:** `backend/core/cache.py`, decorators `cached` em `backend/api/routes/tracks.py` e `frontend/lib/hooks/useManagerData.ts`.

### Confiabilidade e consistencia

#### RNF-07 - Idempotencia de ativacao e prazo

Repetir a confirmacao de uma mesma ativacao ou uma alteracao de prazo com a mesma chave idempotente nao pode criar duas campanhas ativas, duas atribuicoes equivalentes ou dois eventos de historico para a mesma operacao.

**Referencias:** padrao de `Idempotency-Key` em `backend/api/routes/manager.py` e `backend/services/idempotency_service.py`.

#### RNF-08 - Datas deterministicas

Todas as datas de prazo, ativacao, entrada na abrangencia e conclusao devem usar formato ISO no contrato, operar com data de calendario quando a regra for em dias e aplicar a mesma timezone do backend para timestamps. A ordenacao da proxima aula deve produzir o mesmo resultado para o mesmo conjunto de dados.

#### RNF-09 - Auditoria obrigatoria da mutacao

Ativacao, alteracao de abrangencia, alteracao de prazo e atribuicao individual so podem ser consideradas bem-sucedidas quando a configuracao e o evento auditavel correspondente forem persistidos. Falha na auditoria deve fazer a mutacao falhar.

### Usabilidade e operacao

#### RNF-10 - Estados observaveis

Cockpit e home medica devem ter estados identificaveis de carregamento, sucesso, vazio e erro. Uma falha no carregamento de um bloco, como equipes ou duvidas, nao deve apagar os blocos independentes que carregaram com sucesso.

**Referencias:** `frontend/app/manager/cockpit/page.tsx`, `frontend/app/dashboard/page.tsx`, `frontend/app/my-team/page.tsx` e testes Jest existentes.

#### RNF-11 - Compatibilidade dos contratos atuais

Os campos e rotas atuais de trilhas, aulas, escala, equipes, duvidas e troca de plantao devem continuar validos para consumidores existentes. A evolucao deve ser feita com Pydantic v2, `model_validate`/`model_dump` quando aplicavel, TypeScript tipado e migrations incrementais em `supabase/migrations`.

## 5. Regras de negocio consolidadas

- Trilha ativa, no modelo atual, continua significando registro nao excluido logicamente, com `deleted_at IS NULL`. A ativacao da campanha obrigatoria e um evento/configuracao adicional e explicito.
- Campanhas nao sao obrigatorias para todos os medicos do hospital por padrao.
- A abrangencia preferencial e por equipe ou setor; selecao individual existe para excecoes.
- Inclusoes individuais podem complementar a abrangencia, e exclusoes individuais prevalecem sobre equipe ou setor.
- A abrangencia acompanha entradas e saidas enquanto a campanha estiver ativa.
- Atribuicoes sao materializadas na ativacao e em cada evento de entrada ou saida; `entered_scope_at` registra a entrada efetiva, limitada pela ativacao quando necessario.
- Uma saida inativa a atribuicao sem apagar historico; um retorno cria nova entrada elegivel e novo prazo individual.
- O historico de atribuicoes e conclusoes e preservado quando a abrangencia muda.
- O `current_due_date` e compartilhado pelos medicos ja abrangidos e ainda pendentes quando o prazo e alterado.
- O `original_due_date` permanece preservado para calcular ingressantes tardios.
- Para ingressante tardio, o prazo individual usa o intervalo em dias entre a ativacao e o prazo fixo original, contado a partir da data de entrada.
- `individual_due_date` registra o prazo calculado para cada entrada tardia e nao e refeito a partir do prazo atual.
- Alterar o prazo afeta somente medicos ainda nao concluidos.
- Pendencia vencida precede prazo futuro.
- Entre prazos futuros, o prazo mais proximo precede os demais.
- Empate de prazo usa a trilha ativada primeiro.
- Apos a conclusao da aula exibida, a selecao e refeita globalmente.
- Quando nao houver duvida pendente, a home informa que nao ha duvidas aguardando resposta.
- Quando nao houver escala futura, a home informa a ausencia e preserva o acesso a troca de plantao.
- A proxima escala e definida no backend por data e ordem canonica de turnos, excluindo turnos ja iniciados.
- Quando nao houver equipe ou setor associado, a home informa que a associacao ainda nao foi definida.

## 6. Dependencias e validacao recomendada

- Migration Supabase incremental para metadados da campanha, abrangencia, prazos aplicaveis e historico, com RLS hospital-scoped.
- Contratos Pydantic e TypeScript atualizados em conjunto.
- Testes backend para autorizacao, isolamento, formula do ingressante tardio, precedencia de prazos, preservacao de conclusoes, idempotencia e auditoria.
- Testes frontend para redirecionamento, remocao da narrativa financeira, composicao da home, estados vazios e uso dos contratos de escala, equipe e duvidas.
- Testes de integracao para garantir que a alteracao de equipe ou setor reflita na proxima aula sem apagar historico.
- Manter os comandos e padroes existentes de Black, flake8, ESLint, TypeScript, Jest e Playwright descritos em `AGENTS.md`.
