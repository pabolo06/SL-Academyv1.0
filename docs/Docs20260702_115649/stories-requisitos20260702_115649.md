# Stories e Requisitos: Integração das funcionalidades faltantes do painel gestor

## Contexto analisado

Feature baseada em `docs/Docs20260702_115649/discovery20260702_115649.md`, com validação no código existente do projeto.

Arquivos e módulos relevantes identificados:

- `frontend/app/manager/rostering/page.tsx`: rota protegida para gestor, hoje desalinhada por exibir fluxo de médico com `MyScheduleTable`, `SwapRequestForm` e `SwapHistoryTable`.
- `frontend/app/manager/schedule/page.tsx`: página atual de Escala Operacional, usa `scheduleApi.getSchedule`, `scheduleApi.getDoctors`, `scheduleApi.publishSchedule` e `KanbanBoard`.
- `frontend/app/manager/shift-swaps/page.tsx`: página atual de Trocas de Plantão, usa `shiftSwapApi.getPending`, `shiftSwapApi.batchConstraints`, aprovação, rejeição, estados de carregando, erro e vazio.
- `frontend/app/manager/dashboard/page.tsx`, `frontend/components/Sidebar.tsx`, `frontend/components/DashboardLayout.tsx` e `frontend/components/Header.tsx`: pontos de navegação, atalhos e títulos visíveis do gestor.
- `frontend/app/manager/tracks/page.tsx`: página de trilhas com CRUD via `trackApi`, estados de loading, erro e vazio, mas copy desalinhada.
- `frontend/app/manager/users/page.tsx`, `frontend/components/Users/UserCard.tsx` e `frontend/components/Users/UsersTable.tsx`: gestão de equipe via `hospitalApi` e endpoints administrativos.
- `frontend/app/manager/doubts/page.tsx`: Central de Dúvidas com `doubtApi`, `trackApi`, estados de loading, erro e colunas vazias.
- `frontend/lib/api/schedule.ts`: cliente de escala com `getDoctors`, `getSchedule`, `addSlot`, `removeSlot`, `publishSchedule` e `getMyShifts`.
- `frontend/lib/api/shift_swap.ts`: cliente de trocas com pendências, constraints, aprovação e rejeição.
- `frontend/lib/api/ai.ts`: cliente `rosteringApi.chat(messages)` para chat consultivo.
- `frontend/types/index.ts`: tipos `Schedule`, `ScheduleSlot`, `ShiftSwapRequest`, `RosteringChatMessage` e `RosteringChatResponse`.
- `backend/api/routes/schedule.py`: endpoints de escala com isolamento por `hospital_id`, criação automática de semana em rascunho, publicação manager-only e endpoint doctor-only para `my-shifts`.
- `backend/api/routes/shift_swap.py`: endpoints de trocas com `PENDING_MANAGER`, validações, idempotência e isolamento por hospital.
- `backend/api/routes/rostering.py`: chat de rostering com rate limit e rotas legadas de schedule/swaps.
- `backend/api/routes/admin.py`, `backend/api/routes/doubts.py` e `backend/api/routes/tracks.py`: endpoints já usados pelas áreas de equipe, dúvidas e trilhas, com `require_role("manager")` quando aplicável.

## User Stories

### Domínio: Painel de Escala IA

#### US-01: Acessar visão operacional semanal

Como gestor hospitalar, quero acessar `/manager/rostering` como Painel de Escala IA, para monitorar a cobertura e pendências da semana sem entrar no fluxo de edição da escala.

Critérios de aceite:

- Ao acessar `/manager/rostering` autenticado como `manager`, a página deve exibir o título principal "Painel de Escala IA".
- A página não deve exibir as abas "Meus Plantões", "Solicitar Troca" e "Histórico" hoje presentes em `frontend/app/manager/rostering/page.tsx`.
- A página não deve renderizar `MyScheduleTable`, `SwapRequestForm` ou `SwapHistoryTable`.
- A página deve manter `DashboardLayout requiredRole="manager"`.
- Se o usuário não estiver autenticado ou não tiver role `manager`, o controle de acesso existente em `DashboardLayout` e `ProtectedRoute` deve continuar bloqueando o acesso.

#### US-02: Navegar semanas no Painel de Escala IA

Como gestor hospitalar, quero navegar entre semanas no Painel de Escala IA, para analisar cobertura passada, atual e futura.

Critérios de aceite:

- A semana inicial deve ser a segunda-feira da semana atual, seguindo o padrão já usado em `frontend/app/manager/schedule/page.tsx`.
- A página deve ter controles para semana anterior, próxima semana e voltar para semana atual.
- Cada alteração de semana deve chamar `scheduleApi.getSchedule(weekStart)` com `weekStart` no formato `YYYY-MM-DD`.
- O intervalo semanal exibido deve corresponder a 7 dias, de segunda a domingo.
- Enquanto a escala da semana selecionada carrega, a página deve exibir estado de carregamento sem esconder permanentemente dados já carregados de outra semana.

#### US-03: Ver resumo executivo da semana

Como gestor hospitalar, quero ver métricas executivas da semana selecionada, para entender rapidamente o estado operacional da escala.

Critérios de aceite:

- O resumo deve calcular total de plantões da semana a partir de `Schedule.schedule_slots.length`.
- O resumo deve calcular médicos distintos da semana usando `doctor_id` dos slots carregados.
- O resumo deve exibir o status da escala carregada, usando `Schedule.status` com valores `draft` ou `published`.
- O resumo deve exibir quantidade de trocas pendentes usando `shiftSwapApi.getPending()`.
- A ausência de endpoint de gargalos agregados não deve gerar métrica inventada.

#### US-04: Identificar pendências e alertas acionáveis

Como gestor hospitalar, quero ver pendências e alertas acionáveis no Painel de Escala IA, para decidir quando abrir a escala ou revisar trocas.

Critérios de aceite:

- Se não houver escala ou não houver slots na semana, a página deve exibir pendência de criação com CTA para `/manager/schedule`.
- Se a escala estiver em `draft` e houver turnos sem cobertura, a página deve classificar como pendência de planejamento.
- Se a escala estiver em `published` e houver turnos sem cobertura, a página deve classificar como alerta de cobertura.
- Trocas pendentes retornadas por `shiftSwapApi.getPending()` devem aparecer como pendência acionável com CTA para `/manager/shift-swaps`, independentemente da semana selecionada.
- Os CTAs devem navegar para rotas existentes e não executar aprovação, rejeição, criação ou edição diretamente no Painel de Escala IA.

#### US-05: Visualizar prévia compacta da grade semanal

Como gestor hospitalar, quero visualizar uma prévia compacta da semana em grade, para localizar rapidamente dias e turnos sem cobertura.

Critérios de aceite:

- A prévia deve mostrar todos os 7 dias da semana selecionada.
- A prévia deve mostrar os turnos `morning`, `afternoon` e `night`, com labels visíveis "Manhã", "Tarde" e "Noite".
- No desktop, a prévia deve ser uma matriz 7x3.
- No mobile, a prévia deve ser lista agrupada por dia, preservando os três turnos por dia.
- Slots preenchidos devem exibir o médico associado a partir dos dados de `Schedule.schedule_slots`, usando o campo disponível no frontend.
- Células sem slot devem exibir explicitamente "Sem cobertura".
- A prévia deve ser somente leitura e não deve permitir arrastar, adicionar, remover ou publicar slots.

#### US-06: Consultar IA com contexto operacional mínimo

Como gestor hospitalar, quero consultar a IA com contexto da semana selecionada, para receber apoio consultivo sem alterar dados operacionais.

Critérios de aceite:

- O chat deve usar `rosteringApi.chat(messages)` de `frontend/lib/api/ai.ts`.
- Antes da primeira pergunta do gestor, a interface deve indicar um dos estados: pronta com contexto da semana, disponível sem contexto de escala ou indisponível.
- O contexto enviado à IA deve conter apenas agregados permitidos: semana selecionada, status da escala, total de plantões, quantidade de turnos sem cobertura e quantidade de trocas pendentes.
- O contexto enviado à IA não deve incluir dados sensíveis desnecessários, como lista completa de médicos com identificadores, e-mails ou dados de pacientes.
- O chat não deve chamar endpoints de criação, aprovação, rejeição, edição ou publicação.
- Se `rosteringApi.chat` falhar, o painel deve manter os dados operacionais visíveis e exibir erro discreto apenas no bloco de IA.

### Domínio: Escala Operacional

#### US-07: Manter Escala Operacional como fluxo de edição

Como gestor hospitalar, quero que `/manager/schedule` permaneça focada em montar e publicar escala, para separar edição operacional de monitoramento.

Critérios de aceite:

- `/manager/schedule` deve continuar usando `scheduleApi.getSchedule`, `scheduleApi.getDoctors`, `scheduleApi.addSlot`, `scheduleApi.removeSlot`, `scheduleApi.publishSchedule` e `KanbanBoard`.
- A página deve manter o título ou label "Escala Operacional".
- A página deve manter controles de publicação apenas neste fluxo, não no Painel de Escala IA.
- A página deve manter feedback de sucesso após publicação.
- O estado de semana sem slots ou escala recém-criada deve orientar o gestor a montar a escala e não deve parecer falha técnica.

### Domínio: Navegação e dashboard gestor

#### US-08: Expor funções gerenciais ativas na navegação

Como gestor hospitalar, quero ver no menu as funções gerenciais ativas com nomes coerentes, para navegar sem ambiguidade.

Critérios de aceite:

- `frontend/components/Sidebar.tsx` e o drawer de `frontend/components/DashboardLayout.tsx` devem conter os itens ativos: "Trilhas", "Equipe", "Central de Dúvidas", "Escala Operacional", "Trocas de Plantão" e "Painel de Escala IA".
- O item de `/manager/rostering` deve usar label "Painel de Escala IA".
- O item de `/manager/schedule` deve usar label "Escala Operacional".
- O item de `/manager/users` não deve usar "Usuários" ou "Utilizadores" como label principal.
- CDSS, Watcher, Occupational e Burnout não devem ser promovidos como fluxo ativo desta feature.

#### US-09: Ajustar títulos contextuais do cabeçalho

Como gestor hospitalar, quero que o cabeçalho reflita o nome da área atual, para confirmar onde estou no painel.

Critérios de aceite:

- `frontend/components/Header.tsx` deve retornar "Painel de Escala IA" quando `pathname` incluir `/manager/rostering`.
- O título de `/manager/users` deve usar "Equipe Hospitalar".
- O título de `/manager/doubts` deve usar "Central de Dúvidas".
- O título de `/manager/tracks` deve usar "Trilhas de Treinamento" ou "Trilhas", conforme espaço disponível.
- O título de `/manager/schedule` deve permanecer "Escala Operacional".

#### US-10: Diferenciar cards no dashboard gestor

Como gestor hospitalar, quero ver atalhos distintos para Escala Operacional e Painel de Escala IA, para escolher entre editar escala e monitorar a semana.

Critérios de aceite:

- `frontend/app/manager/dashboard/page.tsx` deve manter cards separados para `/manager/schedule` e `/manager/rostering`.
- O card de `/manager/schedule` deve usar label "Escala Operacional" e descrição relacionada a montar, organizar ou publicar plantões.
- O card de `/manager/rostering` deve usar label "Painel de Escala IA" e descrição relacionada a monitorar semana, cobertura, pendências ou apoio consultivo.
- O dashboard não deve usar "Rostering IA" como label visível principal.
- O dashboard deve substituir "Dúvidas Médicas" por "Central de Dúvidas".
- O dashboard deve substituir "Gestão de Usuários" por "Equipe Hospitalar".

### Domínio: Trilhas de Treinamento

#### US-11: Padronizar nomenclatura de trilhas

Como gestor hospitalar, quero que a área de trilhas use nomenclatura consistente, para não confundir treinamento com protocolo clínico assistencial.

Critérios de aceite:

- `frontend/app/manager/tracks/page.tsx` deve usar "Trilhas de Treinamento" como título ou label principal quando houver espaço.
- Versões curtas podem usar "Trilhas".
- A página não deve usar "Protocolos de Treinamento" nesta feature.
- A página não deve usar "Gerenciar Aulas" como título da área de trilhas.
- "Aulas" deve aparecer apenas ao se referir ao conteúdo dentro de uma trilha.
- O CTA de criação deve usar texto ligado a trilha, como "Criar trilha" ou "Nova trilha", e não "Registrar Aula".

#### US-12: Revisar estados mínimos de trilhas

Como gestor hospitalar, quero estados claros na área de trilhas, para saber se devo aguardar, tentar novamente ou criar a primeira trilha.

Critérios de aceite:

- Durante carregamento, a página deve manter skeleton ou indicador equivalente.
- Em erro de `trackApi.getAll`, a página deve exibir mensagem de erro e ação para tentar carregar novamente.
- Quando `tracks.length === 0`, a página deve exibir estado vazio com CTA para criar trilha.
- Em conteúdo com dados, cada trilha deve manter ações existentes de conteúdo, editar e excluir.
- Mensagens de sucesso e erro devem usar termos de trilha, não "protocolo" ou "registro" como nomenclatura principal.

### Domínio: Equipe Hospitalar

#### US-13: Padronizar área de equipe

Como gestor hospitalar, quero que `/manager/users` seja apresentada como Equipe Hospitalar, para gerenciar profissionais do hospital com linguagem adequada ao contexto.

Critérios de aceite:

- `frontend/app/manager/users/page.tsx` deve usar "Equipe Hospitalar" como título principal.
- A descrição deve mencionar profissionais, equipe, médicos e gestores do hospital, sem usar "utilizadores" como termo principal.
- `frontend/components/Users/UserCard.tsx` deve substituir labels como "Total de Utilizadores" por texto alinhado a equipe.
- `frontend/components/Users/UsersTable.tsx` deve substituir "Lista de Utilizadores" por texto alinhado a equipe.
- CTAs devem usar "Adicionar profissional", "Convidar profissional" ou "Gerenciar equipe".

#### US-14: Garantir estados mínimos da equipe

Como gestor hospitalar, quero que a área de equipe tenha estados de carregamento, erro, vazio e dados, para não parecer quebrada quando não houver profissionais listados.

Critérios de aceite:

- `UsersTable` deve continuar exibindo carregamento enquanto busca `/api/admin/users`.
- Em erro de listagem, deve exibir mensagem visível e permitir nova tentativa por refresh existente ou ação equivalente.
- Quando não houver profissionais após filtros ou busca, deve exibir mensagem de vazio.
- Quando a lista total estiver vazia, o estado vazio deve oferecer CTA para convidar ou adicionar profissional.
- O fluxo de convite existente via `/api/admin/users/invite` deve ser preservado.

### Domínio: Central de Dúvidas

#### US-15: Padronizar Central de Dúvidas

Como gestor hospitalar, quero que a área de dúvidas use nomenclatura ampla de equipe, para atender diferentes profissionais sem restringir a médicos.

Critérios de aceite:

- `frontend/app/manager/doubts/page.tsx` deve manter "Central de Dúvidas" como label principal.
- `frontend/app/manager/dashboard/page.tsx`, `frontend/components/Sidebar.tsx`, `frontend/components/DashboardLayout.tsx` e `frontend/components/Header.tsx` devem usar "Central de Dúvidas" ou "Dúvidas" como versão curta.
- A feature não deve usar "Dúvidas Médicas" como padrão visível.
- Textos internos podem usar "dúvidas da equipe" ou "dúvidas dos profissionais".
- O botão de sincronização ou retry existente deve permanecer disponível quando aplicável.

#### US-16: Melhorar estados mínimos da Central de Dúvidas

Como gestor hospitalar, quero estados claros para dúvidas pendentes e resolvidas, para diferenciar ausência de demanda de erro de carregamento.

Critérios de aceite:

- Durante carregamento, `frontend/app/manager/doubts/page.tsx` deve exibir skeleton ou indicador equivalente.
- Em erro, deve exibir mensagem e ação de tentar novamente ou sincronizar.
- Quando `pendingDoubts.length === 0`, a coluna de pendentes deve explicar que não há dúvidas pendentes.
- Quando `answeredDoubts.length === 0`, a coluna de resolvidas deve explicar que não há dúvidas resolvidas.
- O estado vazio não deve ser tratado como falha quando a chamada `doubtApi.getAll` retornar lista vazia.

### Domínio: Trocas de Plantão

#### US-17: Manter trocas pendentes como fluxo próprio

Como gestor hospitalar, quero revisar trocas de plantão em `/manager/shift-swaps`, para aprovar ou rejeitar solicitações no local adequado.

Critérios de aceite:

- `/manager/shift-swaps` deve continuar usando `shiftSwapApi.getPending()`.
- A página deve continuar usando `shiftSwapApi.batchConstraints(requestIds)` como avaliação best-effort das regras.
- Aprovação deve continuar chamando `shiftSwapApi.approve(requestId)` com `Idempotency-Key`.
- Rejeição deve continuar exigindo motivo e chamando `shiftSwapApi.reject(requestId, reason)` com `Idempotency-Key`.
- Quando `requests.length === 0`, o estado vazio deve continuar sendo positivo, indicando ausência de solicitações pendentes.
- O Painel de Escala IA deve apenas apontar para esta página quando houver pendências.

## Requisitos Funcionais

### Domínio: Painel de Escala IA

#### RF-01: Substituir fluxo atual de `/manager/rostering`

O frontend deve substituir o conteúdo atual de `frontend/app/manager/rostering/page.tsx` por uma visão de gestor chamada "Painel de Escala IA", removendo o fluxo de médico atualmente composto por `MyScheduleTable`, `SwapRequestForm` e `SwapHistoryTable`.

Stories relacionadas: US-01.

Integração com código existente: manter `DashboardLayout requiredRole="manager"` e reaproveitar clientes de API existentes em `frontend/lib/api`.

#### RF-02: Implementar estado de semana selecionada

O Painel de Escala IA deve manter estado local de `weekStart` inicializado na segunda-feira da semana atual e oferecer ações de semana anterior, próxima semana e semana atual.

Stories relacionadas: US-02.

Integração com código existente: reaproveitar o helper de cálculo de segunda-feira usado em `frontend/app/manager/schedule/page.tsx` ou função equivalente no mesmo padrão.

#### RF-03: Buscar escala semanal

Ao carregar ou alterar a semana selecionada, o Painel de Escala IA deve buscar dados com `scheduleApi.getSchedule(weekStart)`.

Stories relacionadas: US-02, US-03, US-05.

Integração com código existente: `backend/api/routes/schedule.py` já retorna `ScheduleResponse` filtrado por `hospital_id` e cria rascunho para a semana quando não existir escala.

#### RF-04: Buscar trocas pendentes globais

O Painel de Escala IA deve buscar trocas pendentes com `shiftSwapApi.getPending()` sem filtro semanal.

Stories relacionadas: US-03, US-04.

Integração com código existente: `backend/api/routes/shift_swap.py` expõe `GET /api/shift-swap/pending` para `manager`, filtrando por `hospital_id` e status `PENDING_MANAGER`.

#### RF-05: Calcular métricas permitidas

O Painel de Escala IA deve calcular apenas métricas disponíveis no frontend: total de slots, médicos distintos, status da escala, quantidade de trocas pendentes e turnos sem cobertura calculados contra a grade 7x3.

Stories relacionadas: US-03, US-04, US-05.

Integração com código existente: usar `Schedule.schedule_slots` e `ShiftSwapRequest[]` definidos em `frontend/types/index.ts`.

#### RF-06: Gerar grade semanal 7x3

O Painel de Escala IA deve gerar uma grade de 7 dias por 3 turnos fixos: `morning`, `afternoon` e `night`.

Stories relacionadas: US-05.

Integração com código existente: usar `ScheduleSlot.slot_date` e `ScheduleSlot.shift`; não depender de endpoints novos para catálogo de turnos.

#### RF-07: Classificar ausência de cobertura

O Painel de Escala IA deve classificar cada turno sem slot conforme o status da escala: pendência de planejamento quando `draft`, alerta de cobertura quando `published`.

Stories relacionadas: US-04, US-05.

Integração com código existente: usar `Schedule.status` já retornado por `/api/schedule`.

#### RF-08: Exibir CTAs de ação relacionada

O Painel de Escala IA deve exibir CTAs para `/manager/schedule` quando houver escala vazia ou cobertura incompleta e para `/manager/shift-swaps` quando houver trocas pendentes.

Stories relacionadas: US-04, US-07, US-17.

Integração com código existente: usar rotas Next.js já existentes.

#### RF-09: Implementar chat consultivo no painel

O Painel de Escala IA deve incluir bloco de chat consultivo usando `rosteringApi.chat(messages)`.

Stories relacionadas: US-06.

Integração com código existente: `frontend/lib/api/ai.ts` já expõe `rosteringApi.chat`; `backend/api/routes/rostering.py` aplica rate limit por `check_chat_rate_limit`.

#### RF-10: Limitar contexto enviado ao chat

O contexto operacional enviado ao chat deve ser construído no frontend com agregados e não deve incluir dados pessoais desnecessários.

Stories relacionadas: US-06.

Integração com código existente: usar somente dados agregados derivados de `Schedule` e `ShiftSwapRequest[]`.

#### RF-11: Bloquear ações mutáveis no Painel de Escala IA

O Painel de Escala IA não deve chamar `scheduleApi.addSlot`, `scheduleApi.removeSlot`, `scheduleApi.publishSchedule`, `shiftSwapApi.approve` ou `shiftSwapApi.reject`.

Stories relacionadas: US-04, US-05, US-06, US-07, US-17.

Integração com código existente: manter essas ações em `/manager/schedule` e `/manager/shift-swaps`.

### Domínio: Escala Operacional

#### RF-12: Preservar fluxo de edição em `/manager/schedule`

`frontend/app/manager/schedule/page.tsx` deve continuar sendo a rota responsável por montagem, organização e publicação da escala.

Stories relacionadas: US-07.

Integração com código existente: manter `KanbanBoard` como componente de edição e manter chamadas a `scheduleApi`.

#### RF-13: Clarificar estado de semana sem dados na Escala Operacional

Quando `/manager/schedule` receber uma escala sem slots, a página deve informar que a semana está pronta para montagem e não apresentar tela vazia ambígua.

Stories relacionadas: US-07.

Integração com código existente: `backend/api/routes/schedule.py` cria a escala em rascunho se ela não existir, então o frontend deve tratar `schedule` com `schedule_slots` vazio como estado válido.

### Domínio: Navegação e dashboard gestor

#### RF-14: Atualizar labels da navegação lateral

`Sidebar.tsx` deve atualizar os labels dos itens de gestor para refletir a nomenclatura definida nas notas de discovery.

Stories relacionadas: US-08, US-15.

Integração com código existente: manter os `hrefs` atuais para preservar compatibilidade de rotas.

#### RF-15: Atualizar labels do drawer mobile

`DashboardLayout.tsx` deve atualizar os itens do drawer mobile do gestor com a mesma nomenclatura da navegação desktop.

Stories relacionadas: US-08.

Integração com código existente: manter `MobileDrawer` e arrays `managerItems`.

#### RF-16: Atualizar títulos do cabeçalho

`Header.tsx` deve ajustar a função de título por rota para as áreas ativas do gestor.

Stories relacionadas: US-09.

Integração com código existente: preservar `pathname` via `usePathname`.

#### RF-17: Atualizar atalhos do dashboard gestor

`frontend/app/manager/dashboard/page.tsx` deve atualizar labels e descrições dos atalhos gerenciais ativos.

Stories relacionadas: US-10.

Integração com código existente: manter a estrutura atual de cards e links.

### Domínio: Trilhas de Treinamento

#### RF-18: Padronizar copy de trilhas

`frontend/app/manager/tracks/page.tsx` deve substituir textos visíveis desalinhados por nomenclatura de "Trilhas de Treinamento" e "Trilhas".

Stories relacionadas: US-11, US-12.

Integração com código existente: manter `trackApi.getAll`, `trackApi.create`, `trackApi.update` e `trackApi.delete`.

#### RF-19: Manter CTA de criação de trilha em estados vazios

O estado vazio de trilhas deve oferecer CTA de criação usando o formulário existente de `TrackManagementPage`.

Stories relacionadas: US-12.

Integração com código existente: reaproveitar `handleCreate`.

#### RF-20: Garantir retry em erro de trilhas

Em erro de carregamento de trilhas, a página deve permitir nova execução de `fetchTracks`.

Stories relacionadas: US-12.

Integração com código existente: `fetchTracks` já existe e deve ser exposto como ação de retry quando houver erro.

### Domínio: Equipe Hospitalar

#### RF-21: Padronizar copy da área de equipe

`frontend/app/manager/users/page.tsx`, `UserCard.tsx` e `UsersTable.tsx` devem usar "Equipe Hospitalar", "Equipe" e "profissional" como linguagem principal.

Stories relacionadas: US-13.

Integração com código existente: manter `UserCard` e `UsersTable`.

#### RF-22: Preservar convite de profissional

O fluxo de convite existente em `UsersTable` deve permanecer disponível com CTA renomeado para "Convidar profissional" ou equivalente.

Stories relacionadas: US-13, US-14.

Integração com código existente: manter uso de `/api/admin/users/invite`, implementado em `backend/api/routes/admin.py` com `require_role("manager")` e validação de `hospital_id`.

#### RF-23: Exibir CTA no vazio de equipe

Quando a lista total de profissionais estiver vazia, a tabela deve exibir estado vazio com CTA de convite ou adição de profissional.

Stories relacionadas: US-14.

Integração com código existente: reaproveitar modal ou formulário de convite já existente em `UsersTable`.

### Domínio: Central de Dúvidas

#### RF-24: Padronizar copy da Central de Dúvidas

As telas e atalhos de gestor devem usar "Central de Dúvidas" como label principal para `/manager/doubts`.

Stories relacionadas: US-15.

Integração com código existente: manter `doubtApi.getAll`, `DoubtCard`, filtros por trilha e botão de sincronização.

#### RF-25: Clarificar vazios por coluna em dúvidas

`ManagerDoubtsPage` deve exibir mensagens específicas para ausência de dúvidas pendentes e ausência de dúvidas resolvidas.

Stories relacionadas: US-16.

Integração com código existente: manter `pendingDoubts` e `answeredDoubts` calculados no componente.

#### RF-26: Preservar retry ou sincronização em dúvidas

Em erro de carregamento, a página deve manter ação para executar `fetchInitialData` novamente.

Stories relacionadas: US-16.

Integração com código existente: reaproveitar botão "Sincronizar Dúvidas" ou ação equivalente.

### Domínio: Trocas de Plantão

#### RF-27: Preservar fluxo de aprovação e rejeição

`frontend/app/manager/shift-swaps/page.tsx` deve continuar concentrando aprovação e rejeição de trocas.

Stories relacionadas: US-17.

Integração com código existente: manter `shiftSwapApi.approve`, `shiftSwapApi.reject`, toasts e rollback otimista.

#### RF-28: Preservar estado positivo sem pendências

Quando `shiftSwapApi.getPending()` retornar lista vazia, a página deve continuar exibindo estado positivo de nenhuma solicitação pendente.

Stories relacionadas: US-17.

Integração com código existente: manter lógica baseada em `requests.length === 0`.

## Requisitos Não Funcionais

### Performance

#### RNF-01: Carregamento paralelo no Painel de Escala IA

O Painel de Escala IA deve buscar escala semanal e trocas pendentes em paralelo quando possível, evitando waterfall entre `scheduleApi.getSchedule` e `shiftSwapApi.getPending`.

Critério mensurável: a renderização inicial dos blocos operacionais deve aguardar no máximo uma chamada de rede crítica por domínio, sem chamadas repetidas por célula da grade 7x3.

#### RNF-02: Sem N+1 no cálculo da grade

A prévia compacta deve ser calculada a partir do único payload de `Schedule.schedule_slots`, sem chamadas adicionais por dia, turno ou médico.

Critério mensurável: alterar a semana deve executar uma chamada para `/api/schedule?week_start=...` e uma chamada para `/api/shift-swap/pending`, salvo retries ou refresh explícito.

#### RNF-03: Preservar otimizações existentes

A feature não deve remover cache, carregamento paralelo ou abort controller já usados em `frontend/app/manager/schedule/page.tsx`.

Critério mensurável: `/manager/schedule` deve continuar carregando schedule e doctors sem introduzir waterfall obrigatório.

### Segurança

#### RNF-04: Preservar autorização backend

Toda ação sensível deve continuar validada no backend por sessão, role e `hospital_id`.

Critério mensurável: a feature não deve mover validações de role ou hospital apenas para o frontend.

#### RNF-05: Não expor service role

Nenhuma alteração de frontend ou rota pública deve expor `SUPABASE_SERVICE_ROLE_KEY`.

Critério mensurável: o frontend deve continuar acessando dados por `/api/*` e clientes existentes, sem secrets embutidos.

#### RNF-06: Minimizar dados no chat de IA

O contexto enviado ao chat de IA deve conter apenas agregados operacionais permitidos.

Critério mensurável: payload enviado a `rosteringApi.chat` não deve conter e-mails, dados de pacientes, lista completa de profissionais ou identificadores de usuários quando não forem necessários.

#### RNF-07: Respeitar rate limiting

O chat de rostering deve continuar usando o endpoint `/api/rostering/chat`, preservando `check_chat_rate_limit` no backend.

Critério mensurável: a feature não deve criar endpoint alternativo de chat sem rate limit.

### Usabilidade

#### RNF-08: Estados mínimos nas páginas gerenciais ativas

As páginas `/manager/rostering`, `/manager/schedule`, `/manager/tracks`, `/manager/users`, `/manager/doubts` e `/manager/shift-swaps` devem ter estados de carregando, erro, vazio e conteúdo com dados quando o domínio permitir.

Critério mensurável: cada página deve ter pelo menos um render branch verificável para loading, erro e vazio aplicável.

#### RNF-09: CTAs úteis em estados vazios

Estados vazios devem oferecer CTA quando houver ação óbvia.

Critério mensurável: trilhas vazias devem permitir criar trilha, equipe vazia deve permitir convidar profissional, escala vazia deve apontar para montagem da escala, trocas sem pendências devem permanecer como estado positivo sem CTA obrigatório.

#### RNF-10: Responsividade da prévia semanal

A prévia compacta do Painel de Escala IA deve funcionar em desktop e mobile.

Critério mensurável: desktop deve mostrar matriz 7x3 e mobile deve mostrar lista por dia sem ocultar turnos.

#### RNF-11: Consistência de nomenclatura

Labels principais devem seguir a nomenclatura definida nas notas de discovery.

Critério mensurável: nas áreas gerenciais ativas, não deve haver label principal "Rostering IA", "Usuários", "Utilizadores", "Dúvidas Médicas", "Gerenciar Aulas" ou "Protocolos de Treinamento".

### Confiabilidade

#### RNF-12: Falha do chat não bloqueia painel

Falhas no bloco de IA não devem bloquear métricas, alertas, prévia semanal ou CTAs do Painel de Escala IA.

Critério mensurável: erro em `rosteringApi.chat` deve afetar apenas o componente de chat.

#### RNF-13: Falha de constraints não bloqueia lista de trocas

A avaliação de constraints em `/manager/shift-swaps` deve continuar best-effort.

Critério mensurável: falha em `shiftSwapApi.batchConstraints` não deve impedir renderização de `shiftSwapApi.getPending()`.

#### RNF-14: Idempotência de ações de troca

A feature deve preservar o uso de `Idempotency-Key` em aprovação e rejeição de trocas.

Critério mensurável: chamadas de `shiftSwapApi.approve` e `shiftSwapApi.reject` devem continuar enviando `Idempotency-Key`.

#### RNF-15: Compatibilidade com rotas existentes

A nomenclatura visível pode mudar, mas rotas e nomes técnicos existentes podem permanecer por compatibilidade.

Critério mensurável: `/manager/rostering`, `/manager/schedule`, `/manager/shift-swaps`, `/manager/tracks`, `/manager/users` e `/manager/doubts` devem continuar acessíveis.

## Lacunas deliberadamente não especificadas

- Endpoint de gargalos agregados de cobertura.
- Endpoint formal de alertas de cobertura.
- Endpoint de próximos plantões multi-semana.
- Filtro semanal em `shiftSwapApi.getPending`.
- Fluxos ativos para CDSS, Watcher, Occupational e Burnout nesta feature.
- Alterações de banco ou migrations, pois as notas não exigem novos campos ou tabelas.
