# Stories e Requisitos: Equipes, Minha equipe e trocas de plantão

## Contexto analisado no código existente

Feature em discovery: base integrada de equipes, visão "Minha equipe" para médico e recalibração das trocas de plantão por equipe.

Arquivos e módulos relevantes identificados:

- Backend de equipes: `backend/services/team_service.py`, `backend/models/teams.py`, `backend/api/routes/manager.py`.
- Backend de escala: `backend/api/routes/schedule.py`, `backend/models/schedule.py`.
- Backend de trocas: `backend/api/routes/shift_swap.py`, `backend/services/shift_swap_service.py`, `backend/models/shift_swap.py`.
- Frontend de equipes: `frontend/lib/api/teams.ts`, `frontend/components/Users/TeamsPanel.tsx`, `frontend/components/Users/UsersTable.tsx`.
- Frontend de escala: `frontend/app/manager/schedule/page.tsx`, `frontend/components/KanbanBoard.tsx`, `frontend/lib/api/schedule.ts`.
- Frontend de trocas: `frontend/app/shifts/swap/page.tsx`, `frontend/app/manager/shift-swaps/page.tsx`, `frontend/lib/api/shift_swap.ts`.
- Tipos frontend: `frontend/types/index.ts`, `frontend/types/supabase.ts`.
- Banco e RLS: `supabase/migrations/039_managerial_database_foundation.sql`, `supabase/migrations/009_schedules.sql`, `supabase/migrations/012_shift_swaps.sql`, `supabase/migrations/034_atomic_swap_and_idempotency.sql`, `supabase/migrations/036_security_real_fixes.sql`, `supabase/migrations/037_tighten_profile_and_swap_update_policies.sql`.
- Testes existentes relacionados: `backend/tests/test_team_contracts.py`, `backend/tests/test_shift_swap_service.py`, `backend/tests/test_shift_swap_routes.py`, `frontend/e2e/shift-swap.spec.ts`, `frontend/__tests__/app/manager/rostering.test.tsx`.

Padrões atuais observados:

- Sessão backend validada por cookie e dependências `get_current_user` ou `require_role`.
- Isolamento por `hospital_id` no backend antes de consultar ou mutar dados.
- Supabase RLS como defesa adicional por tenant.
- Pydantic v2 em modelos novos de equipes, com `model_dump` e `ConfigDict`.
- Operações sensíveis de gestor protegidas por `require_role("manager")` ou checagem explícita de `current_user["role"]`.
- Uso de `Idempotency-Key` em mutações gerenciais relevantes, especialmente vínculos de equipe e decisões de troca.
- Contrato frontend via `frontend/lib/api/*`, com normalização entre snake case da API e camel case da UI.

Lacunas atuais relevantes para a feature:

- `hospital_teams` existe, mas ainda não referencia setor real.
- `doctor_team_assignments` existe, mas o serviço atual encerra o vínculo anterior e mantém apenas uma equipe primária ativa por médico.
- `doctor_team_assignments` não possui papel operacional `member`, `lead`, `supervisor` ou `support`.
- `schedule_slots` não possui `team_id`.
- A tela `/manager/schedule` e `KanbanBoard` criam slots apenas com médico, data, turno e notas.
- A elegibilidade atual de troca lista médicos disponíveis no hospital, não médicos ativos na equipe do slot.
- A fila `/manager/shift-swaps` mostra solicitante, alvo, data e turno, mas não equipe ou setor.
- Não existe rota frontend `/my-team` nem contrato backend dedicado para a visão "Minha equipe".
- O código atual de trocas usa enum técnico `PENDING_MANAGER`, `APPROVED_MANUAL`, `APPROVED_AUTO`, `REJECTED`, `CANCELLED`; o discovery define estados MVP `pending`, `approved`, `rejected`, `cancelled`.

## User Stories

### Domínio: Setores e gestão de equipes

#### US-01: Criar equipe com setor

Como gestor, quero criar uma equipe informando um setor existente ou criando um novo setor no mesmo formulário, para representar a organização operacional real do hospital.

Critérios de aceite:

- Dado um usuário com papel global `manager`, quando ele criar uma equipe em `/manager/teams`, então o backend deve persistir a equipe no `hospital_id` do usuário logado.
- Dado um setor existente ativo do mesmo hospital, quando o gestor selecioná-lo no formulário de equipe, então a nova equipe deve ser salva com `hospital_teams.sector_id` apontando para esse setor.
- Dado um nome de novo setor informado no formulário de equipe, quando a criação for confirmada, então o backend deve criar o registro em `hospital_sectors` no mesmo `hospital_id` e vincular a equipe criada a esse setor.
- Dado um setor de outro hospital, quando qualquer payload tentar usá-lo, então o backend deve rejeitar a operação com erro de autorização ou validação.
- Dado um nome de equipe em branco, quando o gestor tentar salvar, então a validação Pydantic em `backend/models/teams.py` deve rejeitar o payload.
- Dado uma equipe criada, quando o gestor visualizar a lista em `/manager/teams`, então a equipe deve exibir nome, setor, status ativo e contagem de médicos ativos.

Componentes e módulos relacionados:

- `backend/models/teams.py`
- `backend/services/team_service.py`
- `backend/api/routes/manager.py`
- `frontend/lib/api/teams.ts`
- Nova rota principal `frontend/app/manager/teams/page.tsx` e componentes próprios do domínio de gestão de equipes.
- `frontend/components/Users/TeamsPanel.tsx` apenas como legado, referência ou atalho, não como destino principal da feature.

#### US-02: Editar equipe e setor vinculado

Como gestor, quero editar nome, descrição, status e setor de uma equipe, para manter a modelagem operacional atualizada sem perder histórico.

Critérios de aceite:

- Dado uma equipe do hospital do gestor, quando ele alterar nome, descrição ou status, então `TeamService.update_team` deve validar `hospital_id` antes de atualizar.
- Dado uma equipe ativa, quando o gestor trocar seu setor para outro setor ativo do mesmo hospital, então `hospital_teams.sector_id` deve ser atualizado.
- Dado um setor inexistente, inativo ou de outro hospital, quando for usado na edição, então a operação deve ser rejeitada.
- Dado uma equipe inativada, quando a lista padrão de equipes for carregada sem `include_inactive`, então a equipe inativa não deve aparecer como opção operacional para novas escalas ou novos vínculos.
- Dado uma equipe inativada, quando houver histórico de vínculos ou slots antigos, então os registros históricos não devem ser apagados.

Componentes e módulos relacionados:

- `backend/services/team_service.py`
- `supabase/migrations/039_managerial_database_foundation.sql`
- `frontend/lib/api/teams.ts`

#### US-03: Gerenciar setores somente dentro do formulário de equipe

Como gestor, quero criar setores no fluxo de criação ou edição de equipe, para cadastrar a operação necessária sem navegar para um CRUD separado.

Critérios de aceite:

- Dado o MVP, quando o gestor acessar `/manager/teams`, então deve existir campo ou select de setor no formulário de equipe.
- Dado o MVP, quando o gestor precisar de um setor novo, então a criação deve estar disponível no próprio formulário de equipe.
- Dado o MVP, quando o gestor navegar pela aplicação, então não deve existir tela separada de CRUD de setores para gestor.
- Dado um setor criado pelo formulário, quando a criação da equipe falhar por validação de equipe, então o comportamento deve evitar setor órfão ou retornar erro controlado que permita retry sem duplicação indevida.

Componentes e módulos relacionados:

- `frontend/app/manager/teams` a ser criado ou consolidado como rota própria
- `frontend/lib/api/teams.ts`
- `backend/services/team_service.py`

### Domínio: Vínculos médico equipe

#### US-04: Vincular médico a múltiplas equipes ativas

Como gestor, quero vincular um médico a mais de uma equipe ativa quando fizer sentido operacional, para refletir coberturas reais entre setores e equipes.

Critérios de aceite:

- Dado um médico ativo no mesmo `hospital_id`, quando o gestor vincular o médico a uma equipe ativa, então um registro ativo deve ser criado em `doctor_team_assignments`.
- Dado que o médico já possui vínculo ativo com outra equipe, quando o gestor vincular uma nova equipe, então o vínculo anterior não deve ser encerrado automaticamente.
- Dado que o médico já possui vínculo ativo com a mesma equipe, quando o gestor tentar criar duplicidade ativa para o mesmo par `(hospital_id, doctor_id, team_id)`, então a operação deve retornar sucesso idempotente ou erro de conflito controlado sem criar novo registro ativo duplicado.
- Dado um médico de outro hospital ou com papel diferente de `doctor`, quando o gestor tentar vinculá-lo, então a operação deve ser rejeitada.
- Dado o serviço atual em `TeamService.assign_doctor`, quando a feature for implementada, então a regra que encerra automaticamente o vínculo primário anterior deve ser substituída por suporte a múltiplos vínculos ativos.

Componentes e módulos relacionados:

- `backend/services/team_service.py`
- `backend/api/routes/manager.py`
- `supabase/migrations/039_managerial_database_foundation.sql`
- `frontend/components/Users/UsersTable.tsx`

#### US-05: Definir equipe primária como destaque

Como gestor, quero marcar uma equipe primária para o médico, para orientar ordenação e defaults sem limitar as demais equipes ativas.

Critérios de aceite:

- Dado um médico com múltiplos vínculos ativos, quando o gestor marcar um vínculo como primário, então os demais vínculos ativos do mesmo médico no mesmo hospital devem ficar com `is_primary = false`.
- Dado o mesmo médico e hospital, quando forem consultados vínculos ativos, então deve existir no máximo um vínculo com `is_primary = true`.
- Dado a visão `/my-team`, quando o médico tiver equipe primária, então ela deve aparecer em destaque ou primeiro na ordenação.
- Dado a elegibilidade de troca, quando o médico tiver equipe primária, então `is_primary` não deve ser usado como critério de elegibilidade.

Componentes e módulos relacionados:

- `backend/services/team_service.py`
- `backend/models/teams.py`
- `frontend/types/index.ts`

#### US-06: Registrar papel operacional no vínculo

Como gestor, quero registrar o papel operacional do médico dentro da equipe, para diferenciar membro, líder, supervisor e apoio sem criar permissões paralelas.

Critérios de aceite:

- Dado um vínculo médico equipe, quando o gestor criar ou editar o vínculo, então o payload deve aceitar apenas `member`, `lead`, `supervisor` ou `support`.
- Dado um valor fora do enum permitido, quando enviado ao backend, então a validação deve retornar erro 422 ou equivalente.
- Dado a lista de membros da equipe, quando exibida para gestor e médico, então o papel operacional deve aparecer como contexto do membro.
- Dado a autorização de endpoints, quando o vínculo tiver papel `lead`, `supervisor` ou `support`, então isso não deve conceder permissões de gestor.
- Dado a elegibilidade de troca no MVP, quando o alvo for membro ativo da equipe do slot, então o papel operacional não deve bloquear a troca.

Componentes e módulos relacionados:

- `backend/models/teams.py`
- `backend/services/team_service.py`
- `frontend/types/index.ts`

#### US-07: Remover vínculo preservando histórico

Como gestor, quero remover um médico de uma equipe encerrando o vínculo ativo, para corrigir a composição sem apagar histórico.

Critérios de aceite:

- Dado um vínculo ativo entre médico e equipe do mesmo hospital, quando o gestor remover o médico, então `ended_at` deve ser preenchido.
- Dado um vínculo encerrado, quando a composição ativa da equipe for consultada, então o médico não deve aparecer como membro ativo.
- Dado um vínculo encerrado, quando histórico ou auditoria forem consultados por rotinas internas, então o registro deve continuar existindo.
- Dado uma equipe incorreta ou de outro hospital, quando a remoção for solicitada, então o backend deve retornar 404 ou 403 sem alterar dados.

Componentes e módulos relacionados:

- `backend/services/team_service.py`
- `backend/api/routes/manager.py`
- `services.audit_logger`

### Domínio: Contrato de equipes

#### US-08: Consumir equipes por contrato genérico seguro

Como usuário autenticado, quero que as equipes sejam expostas por um contrato coerente e seguro, para que gestor e médico usem a mesma base sem acoplamento exclusivo a rotas gerenciais.

Critérios de aceite:

- Dado um usuário autenticado, quando consultar equipes por `/api/teams`, então o backend deve derivar `hospital_id` da sessão e nunca do payload.
- Dado um usuário `manager`, quando consultar equipes do hospital, então pode receber equipes e composição operacional necessárias para gestão.
- Dado um usuário `doctor`, quando consultar equipes, então deve receber apenas equipes nas quais possui vínculo ativo no hospital atual.
- Dado um usuário `doctor`, quando tentar consultar uma equipe arbitrária fora de seus vínculos ativos, então o backend deve retornar 403 ou 404.
- Dado rotas mutáveis de criação, edição, inativação e vínculos, quando acessadas por `doctor`, então devem retornar 403.
- Dado a tela `/my-team`, quando precisar do payload agregado do médico, então deve usar endpoint específico `/api/teams/my-team`, separado da listagem genérica.

Componentes e módulos relacionados:

- `backend/api/routes/teams.py` ou rota equivalente para `/api/teams` e `/api/teams/my-team`
- `backend/api/routes/manager.py`, mantendo operações mutáveis restritas a `manager`
- `utils.session.get_current_user`
- `middleware.auth.require_role`

### Domínio: Minha equipe

#### US-09: Visualizar Minhas equipes ativas

Como médico, quero visualizar todas as minhas equipes ativas no hospital atual, para entender minha composição operacional sem depender da tela de gestor.

Critérios de aceite:

- Dado um usuário `doctor`, quando acessar `/my-team`, então a tela deve carregar apenas equipes com vínculo ativo em `doctor_team_assignments` para o médico logado.
- Dado um médico com múltiplas equipes ativas, quando a tela carregar, então todas devem aparecer.
- Dado uma equipe primária, quando a lista for renderizada, então ela deve aparecer primeiro ou destacada como default.
- Dado uma equipe inativa ou vínculo encerrado, quando a tela carregar, então ela não deve aparecer como equipe ativa.
- Dado um usuário `manager`, quando acessar a visão gerencial equivalente, então o backend deve respeitar o `hospital_id` do gestor e não expor dados fora do tenant.

Componentes e módulos relacionados:

- Nova rota frontend `frontend/app/my-team/page.tsx`
- `frontend/components/DashboardLayout.tsx`
- Novo método em `frontend/lib/api/teams.ts` ou arquivo de API equivalente

#### US-10: Ver composição operacional permitida

Como médico, quero ver a composição básica das minhas equipes, para saber quem está alocado comigo sem acessar dados sensíveis dos colegas.

Critérios de aceite:

- Dado uma equipe ativa do médico, quando a composição for exibida, então cada membro visível deve mostrar nome, papel operacional na equipe, equipe ou setor e status básico do dia.
- Dado um colega sem plantão hoje naquela equipe, quando a composição for exibida, então o status deve indicar ausência de plantão hoje sem mostrar histórico.
- Dado a resposta do endpoint, então ela não deve incluir telefone, email pessoal, dados pessoais, métricas educacionais, avaliações, risco, notas internas, aderência, dados de pacientes ou contexto clínico.
- Dado um médico logado, quando a equipe não estiver vinculada a ele, então a composição dessa equipe não deve ser retornada.

Componentes e módulos relacionados:

- Novo endpoint de "Minha equipe"
- `backend/services/team_service.py`, estendido ou serviço dedicado
- `frontend/types/index.ts`

#### US-11: Ver escala de hoje por equipe

Como médico, quero ver a escala de hoje de cada uma das minhas equipes, para entender o contexto operacional do dia.

Critérios de aceite:

- Dado uma equipe ativa do médico, quando existirem slots de hoje com `schedule_slots.team_id` igual à equipe, então a tela `/my-team` deve exibir esses slots agrupados pela equipe.
- Dado que o médico tenha plantão hoje, quando a tela carregar, então o slot do próprio médico deve ser destacado.
- Dado que o médico não tenha plantão hoje, quando a tela carregar, então a tela ainda deve mostrar suas equipes ativas e a escala de hoje dessas equipes.
- Dado slots sem `team_id`, quando a tela buscar escala por equipe, então esses slots não devem ser misturados a nenhuma equipe.
- Dado escalas não publicadas, quando o médico consultar a tela, então a resposta deve herdar apenas a regra de publicação já usada em `GET /api/schedule/my-shifts`, filtrando `schedules.status = published`.
- Dado a tela `/my-team`, quando buscar escala, então a consulta deve usar o contexto de hoje por equipe e não herdar a janela semanal de `GET /api/schedule/my-shifts`.

Componentes e módulos relacionados:

- `backend/api/routes/schedule.py`
- Novo endpoint de "Minha equipe"
- `frontend/app/my-team/page.tsx`

### Domínio: Escala por equipe

#### US-12: Vincular equipe ao slot de plantão

Como gestor, quero selecionar uma equipe ao criar ou editar um plantão na escala, para que o plantão tenha contexto operacional claro.

Critérios de aceite:

- Dado a tela `/manager/schedule`, quando o gestor criar um slot, então deve ser possível selecionar uma equipe ativa do hospital.
- Dado uma equipe selecionada, quando o slot for salvo, então `schedule_slots.team_id` deve armazenar o ID da equipe.
- Dado uma equipe selecionada, quando o slot for exibido no Kanban, então o setor deve ser derivado de `hospital_teams.sector_id`.
- Dado um `team_id` ausente, quando o gestor tentar criar ou editar novo slot no MVP, então o backend deve rejeitar a operação e a UI deve impedir o envio inválido.
- Dado um `team_id` de outro hospital, quando enviado no payload, então o backend deve rejeitar a criação do slot.
- Dado o modelo atual `ScheduleSlotCreate`, quando a feature for implementada, então o modelo deve incluir `team_id`.

Componentes e módulos relacionados:

- `backend/models/schedule.py`
- `backend/api/routes/schedule.py`
- `frontend/app/manager/schedule/page.tsx`
- `frontend/components/KanbanBoard.tsx`
- `frontend/lib/api/schedule.ts`

#### US-13: Filtrar ou visualizar escala por equipe e setor

Como gestor, quero filtrar ou visualizar a escala por equipe e setor, para revisar cobertura operacional com menos ruído.

Critérios de aceite:

- Dado a tela `/manager/schedule`, quando houver equipes e setores cadastrados, então o gestor deve conseguir identificar o setor e a equipe associados a cada slot.
- Dado um filtro de equipe ou setor aplicado, quando a escala for exibida, então apenas slots compatíveis com o filtro devem permanecer visíveis.
- Dado nenhum filtro aplicado, quando a escala for exibida, então os slots da semana devem continuar visíveis como no comportamento atual.
- Dado slots legados sem equipe, quando exibidos para gestor, então devem aparecer como pendentes de classificação ou equivalente explícito.

Componentes e módulos relacionados:

- `frontend/app/manager/schedule/page.tsx`
- `frontend/components/KanbanBoard.tsx`
- `frontend/lib/api/schedule.ts`

#### US-13A: Classificar slot legado sem equipe

Como gestor, quero classificar slots legados sem equipe em `/manager/schedule`, para liberar o fluxo de troca por equipe somente depois que o contexto operacional estiver correto.

Critérios de aceite:

- Dado um slot existente sem `team_id`, quando o gestor visualizar `/manager/schedule`, então a UI deve indicá-lo como pendente de classificação.
- Dado um slot existente sem `team_id`, quando o gestor selecionar uma equipe ativa do mesmo hospital e salvar, então o backend deve preencher `schedule_slots.team_id`.
- Dado um `team_id` de outro hospital, equipe inexistente ou equipe inativa, quando usado para classificar o slot, então o backend deve rejeitar a operação.
- Dado um slot sem `team_id`, enquanto ele não for classificado, então candidatos, criação e aprovação de troca por equipe devem permanecer bloqueados.

Componentes e módulos relacionados:

- `backend/models/schedule.py`
- `backend/api/routes/schedule.py`
- `frontend/app/manager/schedule/page.tsx`
- `frontend/components/KanbanBoard.tsx`
- `frontend/lib/api/schedule.ts`

### Domínio: Trocas de plantão por equipe

#### US-14: Listar candidatos de troca pela equipe do slot

Como médico, quero ver candidatos de troca da mesma equipe do plantão, para solicitar substituição preservando o contexto operacional correto.

Critérios de aceite:

- Dado um slot futuro próprio com `team_id` preenchido, quando o médico abrir candidatos para troca, então o backend deve listar apenas médicos ativos na mesma equipe do slot e no mesmo hospital.
- Dado um médico ativo em outra equipe, quando ele não tiver vínculo ativo com a equipe do slot, então ele não deve aparecer como candidato.
- Dado o próprio médico solicitante, quando candidatos forem listados, então ele deve ser excluído.
- Dado um slot sem `team_id`, quando candidatos forem solicitados, então o backend deve retornar erro explícito indicando que o plantão precisa ser classificado pelo gestor.
- Dado as regras atuais de escala, quando houver conflito de horário, descanso mínimo, carga semanal ou papel médico inválido, então o candidato deve ser bloqueado ou a validação deve impedir a solicitação conforme a regra existente.

Componentes e módulos relacionados:

- `backend/api/routes/shift_swap.py`
- `backend/services/shift_swap_service.py`
- `frontend/app/shifts/swap/page.tsx`
- `frontend/lib/api/shift_swap.ts`

#### US-15: Criar solicitação de troca validando equipe

Como médico, quero solicitar troca apenas para plantões próprios elegíveis, para evitar pedidos fora do contexto da equipe do plantão.

Critérios de aceite:

- Dado um usuário `doctor`, quando criar solicitação, então `requester_id` deve ser o usuário logado e não valor do payload.
- Dado um slot futuro próprio do médico, quando o slot tiver `team_id`, então o backend deve validar que o alvo possui vínculo ativo com a mesma equipe no mesmo hospital.
- Dado um slot futuro próprio sem `team_id`, quando o médico tentar solicitar troca, então a solicitação deve ser bloqueada.
- Dado um alvo de outro hospital, papel diferente de `doctor` ou vínculo encerrado com a equipe do slot, quando a solicitação for enviada, então a operação deve ser rejeitada.
- Dado uma solicitação válida no MVP, quando criada pelo contrato de troca por equipe, então o status público deve ser `pending`.
- Dado o fluxo público de troca por equipe no MVP, quando uma solicitação for criada, então ela não deve usar autoaprovação por status Elite; se a autoaprovação legado continuar existindo no código, ela deve ficar fora deste fluxo ou ser desativada para solicitações criadas por este contrato.
- Dado o código atual em `create_swap_request`, quando a feature for implementada, então a validação hospitalar existente deve ser preservada e acrescida da validação por `schedule_slots.team_id`.

Componentes e módulos relacionados:

- `backend/api/routes/shift_swap.py`
- `backend/models/shift_swap.py`
- `backend/services/shift_swap_service.py`

#### US-16: Aprovar troca revalidando equipe de forma atômica

Como gestor, quero aprovar uma troca somente se o substituto ainda for elegível para a equipe do slot, para manter auditoria e segurança operacional.

Critérios de aceite:

- Dado uma solicitação `pending`, quando o gestor aprovar, então o backend deve revalidar que slot, solicitante, substituto, equipe e setor pertencem ao mesmo `hospital_id`.
- Dado uma solicitação `pending`, quando o substituto não tiver mais vínculo ativo com a equipe do slot, então a aprovação deve ser rejeitada.
- Dado uma aprovação válida, quando executada, então a atualização de `schedule_slots.doctor_id` e a decisão da solicitação devem ocorrer na mesma operação transacional.
- Dado retry de aprovação com a mesma chave de idempotência, quando a primeira aprovação já tiver sido aplicada, então a operação não deve duplicar efeito operacional.
- Dado uma solicitação em estado final, quando o gestor tentar aprovar, então o backend deve rejeitar a transição.
- Dado a RPC atual `approve_shift_swap_atomic`, quando a feature for implementada, então ela deve passar a validar `team_id` do slot e elegibilidade ativa do substituto na equipe.

Componentes e módulos relacionados:

- `backend/api/routes/shift_swap.py`
- `supabase/migrations/034_atomic_swap_and_idempotency.sql`
- `services.idempotency_service`

#### US-17: Recusar troca mantendo estado final

Como gestor, quero recusar uma solicitação pendente, para registrar uma decisão sem alterar a escala.

Critérios de aceite:

- Dado uma solicitação `pending`, quando o gestor recusar com motivo, então o status deve mudar para `rejected`.
- Dado a recusa, quando concluída, então `schedule_slots.doctor_id` não deve ser alterado.
- Dado uma solicitação `approved`, `rejected` ou `cancelled`, quando o gestor tentar recusar, então a operação deve ser rejeitada.
- Dado a fila `/manager/shift-swaps`, quando a recusa for concluída, então a solicitação não deve permanecer na lista de pendentes.

Componentes e módulos relacionados:

- `backend/api/routes/shift_swap.py`
- `frontend/app/manager/shift-swaps/page.tsx`
- `supabase/migrations/036_security_real_fixes.sql`

#### US-18: Cancelar solicitação própria pendente

Como médico, quero cancelar uma solicitação própria ainda pendente, para desfazer um pedido antes da decisão do gestor.

Critérios de aceite:

- Dado uma solicitação própria em estado `pending`, quando o médico cancelar, então o status deve mudar para `cancelled`.
- Dado uma solicitação de outro médico, quando o médico tentar cancelar, então o backend deve retornar 403 ou 404.
- Dado uma solicitação em estado `approved`, `rejected` ou `cancelled`, quando o médico tentar cancelar, então a operação deve ser rejeitada ou tratada como idempotente apenas para `cancelled`.
- Dado o cancelamento, quando concluído, então nenhum slot deve ser alterado.

Componentes e módulos relacionados:

- `backend/api/routes/shift_swap.py`
- `frontend/app/shifts/swap/page.tsx`

#### US-19: Ver fila de trocas com equipe e setor

Como gestor, quero ver equipe e setor em cada solicitação de troca, para decidir com contexto operacional suficiente.

Critérios de aceite:

- Dado solicitações pendentes do hospital, quando `/manager/shift-swaps` carregar, então cada item deve exibir equipe e setor derivados do slot.
- Dado slot sem `team_id`, quando aparecer em histórico ou estado excepcional, então a UI deve indicar que o plantão está sem equipe classificada.
- Dado a lista de pendentes, quando houver múltiplas solicitações, então o backend deve evitar consultas N mais 1 para nomes, equipe, setor e dados do slot.
- Dado a tela atual, quando houver solicitante, alvo, data, turno, equipe e setor, então nenhum dado sensível adicional deve ser exibido.

Componentes e módulos relacionados:

- `backend/api/routes/shift_swap.py`
- `frontend/app/manager/shift-swaps/page.tsx`
- `frontend/lib/api/shift_swap.ts`

## Requisitos Funcionais

### RF: Setores

#### RF-01: Criar tabela hospital_sectors

O sistema deve persistir setores em `hospital_sectors` com `id`, `hospital_id`, `name`, status ativo ou inativo, timestamps e campos necessários para histórico.

Stories relacionadas: US-01, US-02, US-03.

Integração com código existente:

- Nova migration em `supabase/migrations/`.
- Padrão semelhante a `hospital_teams` em `039_managerial_database_foundation.sql`.
- RLS por `hospital_id` e escrita restrita a `manager`.

#### RF-02: Vincular hospital_teams a hospital_sectors

O sistema deve adicionar `hospital_teams.sector_id` obrigatório para novas equipes e validado por `hospital_id`.

Stories relacionadas: US-01, US-02.

Integração com código existente:

- Atualizar selects e payloads em `TeamService`.
- Atualizar `HospitalTeamCreate`, `HospitalTeamUpdate`, `HospitalTeamResponse` e `HospitalTeamListItem`.
- Atualizar tipos `HospitalTeam`, `HospitalTeamCreate` e `HospitalTeamUpdate` em `frontend/types/index.ts`.

#### RF-03: Criar setor embutido no fluxo de equipe

O backend deve aceitar, no fluxo de criação ou edição de equipe, a seleção de um `sector_id` existente ou a criação controlada de um novo setor no mesmo `hospital_id`.

Stories relacionadas: US-01, US-03.

Integração com código existente:

- Estender `TeamService.create_team` e `TeamService.update_team`.
- Estender `frontend/lib/api/teams.ts`.
- Implementar ou consolidar formulário de equipes na rota dedicada `/manager/teams`; `TeamsPanel` pode servir apenas como referência legado ou atalho.

#### RF-04: Não expor CRUD separado de setores no MVP

O frontend não deve criar rota própria para CRUD de setores no MVP.

Stories relacionadas: US-03.

Integração com código existente:

- Manter a gestão de setores embutida no formulário de equipe.

### RF: Equipes e vínculos

#### RF-05: Permitir múltiplos vínculos ativos por médico

O sistema deve permitir múltiplos vínculos ativos de um médico com equipes diferentes no mesmo hospital.

Stories relacionadas: US-04.

Integração com código existente:

- Alterar a regra atual de `TeamService.assign_doctor`, que encerra o vínculo anterior.
- Adicionar ou ajustar índice único ativo por `(hospital_id, doctor_id, team_id)`.
- Preservar índice de no máximo uma equipe primária ativa por `(hospital_id, doctor_id)`.

#### RF-06: Impedir duplicidade ativa do mesmo médico na mesma equipe

O sistema deve impedir mais de um vínculo ativo para o mesmo par `(hospital_id, doctor_id, team_id)`.

Stories relacionadas: US-04.

Integração com código existente:

- Migration com unique index parcial em `doctor_team_assignments`.
- Serviço deve tratar conflito como resposta controlada.

#### RF-07: Manter uma única equipe primária ativa por médico

O sistema deve garantir no máximo um vínculo ativo com `is_primary = true` por `(hospital_id, doctor_id)`.

Stories relacionadas: US-05.

Integração com código existente:

- Reaproveitar o índice `idx_doctor_team_assignments_primary_unique`.
- Atualizar serviço para desmarcar demais vínculos ativos ao definir uma equipe como primária.

#### RF-08: Registrar papel operacional no vínculo

O sistema deve adicionar campo `role` em `doctor_team_assignments` com valores `member`, `lead`, `supervisor` e `support`.

Stories relacionadas: US-06.

Integração com código existente:

- Atualizar `DoctorTeamAssignmentResponse` em `backend/models/teams.py`.
- Atualizar `ASSIGNMENT_SELECT` e payloads em `backend/services/team_service.py`.
- Atualizar tipos frontend `DoctorTeamAssignment`.

#### RF-09: Encerrar vínculos por ended_at

O sistema deve remover médico de equipe preenchendo `ended_at`, sem apagar o registro.

Stories relacionadas: US-07.

Integração com código existente:

- Manter e generalizar comportamento de `TeamService.remove_doctor`.
- Ajustar consultas para não depender de `is_primary = true` ao remover.

#### RF-10: Preservar histórico operacional de equipes e vínculos

O sistema deve preservar histórico operacional por inativação de equipes e encerramento de vínculos via `ended_at`, sem exigir auditoria detalhada ampla como requisito do MVP.

Stories relacionadas: US-01, US-02, US-04, US-05, US-06, US-07.

Integração com código existente:

- Reaproveitar auditoria existente quando já houver suporte no projeto, sem bloquear o MVP em novos eventos detalhados para todas as mutações.

### RF: Contrato de equipes

#### RF-11: Expor leitura segura de equipes para médico

O sistema deve expor `/api/teams` para leitura segura/listagem de equipes conforme perfil e hospital, e `/api/teams/my-team` para o payload agregado da tela "Minha equipe".

Stories relacionadas: US-08, US-09, US-10.

Integração com código existente:

- Criar `/api/teams` usando `get_current_user` para leitura segura conforme perfil.
- Criar `/api/teams/my-team` usando `get_current_user` para payload agregado da tela do médico.
- Evitar depender de `/api/manager/teams` para a experiência do médico.

#### RF-12: Manter mutações de equipes restritas ao gestor

O sistema deve permitir criação, edição, inativação e gestão de vínculos apenas a usuários `manager`.

Stories relacionadas: US-01, US-02, US-04, US-07, US-08.

Integração com código existente:

- Manter `require_role("manager")` nas rotas mutáveis atuais e novas.

### RF: Minha equipe

#### RF-13: Criar rota frontend /my-team

O frontend deve disponibilizar rota `/my-team` para médicos visualizarem suas equipes ativas e escala de hoje.

Stories relacionadas: US-09, US-10, US-11.

Integração com código existente:

- Criar `frontend/app/my-team/page.tsx`.
- Usar `DashboardLayout` ou padrão equivalente de rota protegida.
- Adicionar chamada em `frontend/lib/api/teams.ts` ou novo módulo de API.

#### RF-14: Retornar payload mínimo de Minha equipe

O backend deve retornar para `/my-team` apenas equipes ativas do médico, setor, membros permitidos e escala de hoje por equipe.

Stories relacionadas: US-09, US-10, US-11.

Integração com código existente:

- Consultar `doctor_team_assignments`, `hospital_teams`, `hospital_sectors`, `profiles` e `schedule_slots`.
- Filtrar por `hospital_id`, vínculo ativo e data atual.
- Não incluir métricas gerenciais, educacionais ou dados clínicos.

#### RF-15: Ordenar por equipe primária

O payload de "Minha equipe" deve ordenar a equipe primária antes das demais, sem ocultar outras equipes ativas.

Stories relacionadas: US-05, US-09.

Integração com código existente:

- Usar `is_primary` como ordenação ou destaque, não como autorização.

### RF: Escala

#### RF-16: Adicionar team_id em schedule_slots

O sistema deve adicionar `schedule_slots.team_id` como fonte de verdade do contexto operacional do plantão.

Stories relacionadas: US-11, US-12, US-14, US-15, US-16.

Integração com código existente:

- Migration em `supabase/migrations/`.
- Atualizar `ScheduleSlotCreate` e `ScheduleSlotResponse`.
- Atualizar selects em `backend/api/routes/schedule.py`.
- Atualizar tipos e normalizadores em `frontend/lib/api/schedule.ts`.
- Permitir atualização controlada de `schedule_slots.team_id` para classificar slots legados em `/manager/schedule`.

#### RF-17: Validar team_id na criação do slot

O backend deve validar que `team_id` pertence ao mesmo `hospital_id` do schedule antes de criar ou atualizar slot.

Stories relacionadas: US-12.

Integração com código existente:

- Estender `add_schedule_slot` em `backend/api/routes/schedule.py`.
- Estender endpoint de edição ou classificação de slot para validar `team_id` ao preencher slots legados.
- Manter validação de papel `manager`.

#### RF-18: Exibir equipe e setor na escala do gestor

A tela `/manager/schedule` deve mostrar equipe e setor associados aos slots.

Stories relacionadas: US-12, US-13.

Integração com código existente:

- Atualizar `KanbanBoard` para carregar equipes ativas, permitir seleção e renderizar metadados.
- Atualizar `scheduleApi.getSchedule` e `scheduleApi.addSlot`.

#### RF-19: Tratar slot legado sem equipe como pendente de classificação

Slots sem `team_id` devem ser exibidos ao gestor como pendentes de classificação e bloqueados para troca.

Stories relacionadas: US-11, US-13, US-14, US-15, US-19.

Integração com código existente:

- Ajustar endpoints de troca para retornar erro explícito.
- Ajustar UI de gestor para identificar slots não classificados e permitir classificação por equipe ativa do mesmo hospital.

### RF: Trocas de plantão

#### RF-20: Filtrar candidatos pela equipe do slot

O endpoint de candidatos de troca deve usar `schedule_slots.team_id` para listar apenas médicos com vínculo ativo na mesma equipe.

Stories relacionadas: US-14.

Integração com código existente:

- Alterar `available_doctors_for_slot` em `backend/api/routes/shift_swap.py`.
- Alterar `get_available_doctors` em `backend/services/shift_swap_service.py` para receber `team_id` ou slot.

#### RF-21: Bloquear solicitação para slot sem team_id

O backend deve bloquear criação de troca quando o slot não tiver `team_id`.

Stories relacionadas: US-14, US-15.

Integração com código existente:

- Alterar `create_swap_request` em `backend/api/routes/shift_swap.py`.

#### RF-22: Validar equipe na criação da solicitação

O backend deve validar que o alvo possui vínculo ativo com a equipe do slot antes de criar solicitação.

Stories relacionadas: US-15.

Integração com código existente:

- Consultar `doctor_team_assignments` com `ended_at IS NULL`.
- Preservar validação de hospital, papel médico, slot próprio e slot futuro.

#### RF-23: Revalidar equipe na aprovação

O backend deve revalidar a elegibilidade por equipe no momento da aprovação.

Stories relacionadas: US-16.

Integração com código existente:

- Alterar `approve_swap_request` e a RPC `approve_shift_swap_atomic`.
- Preservar idempotência existente.

#### RF-24: Preservar transição final de estados

O sistema deve permitir apenas as transições `pending` para `approved`, `pending` para `rejected` e `pending` para `cancelled`, com `approved`, `rejected` e `cancelled` como estados finais.

Stories relacionadas: US-16, US-17, US-18.

Integração com código existente:

- Adaptar ou mapear o enum atual em `backend/models/shift_swap.py`.
- Ajustar frontend `SwapStatus` em `frontend/types/index.ts`.
- Preservar compatibilidade com RPCs atômicas ou migrá-las de forma controlada.
- Garantir que o fluxo público de troca por equipe não use autoaprovação por status Elite; toda solicitação criada por médico entra como `pending` e só `manager` aprova ou recusa.

#### RF-25: Exibir equipe e setor na fila de trocas

O backend deve enriquecer a fila de trocas com equipe e setor do slot, e a UI `/manager/shift-swaps` deve exibir esses campos.

Stories relacionadas: US-19.

Integração com código existente:

- Atualizar `get_pending_requests` em `backend/api/routes/shift_swap.py`.
- Atualizar `ShiftSwapRequestResponse` e tipos frontend.
- Atualizar `ManagerShiftSwapsPage`.

## Requisitos Não Funcionais

### Segurança

#### RNF-01: Isolamento por hospital_id

Toda leitura e escrita da feature deve derivar `hospital_id` da sessão validada e filtrar ou validar esse valor antes de acessar dados.

Métrica verificável: testes de backend devem cobrir rejeição de equipe, setor, slot e troca de outro hospital.

#### RNF-02: RLS como defesa adicional

As tabelas `hospital_sectors`, `hospital_teams`, `doctor_team_assignments`, `schedule_slots` e `shift_swap_requests` devem possuir RLS compatível com o acesso por hospital e papel global.

Métrica verificável: migrations devem habilitar RLS e definir policies de select, insert, update e delete quando aplicável.

#### RNF-03: Não expor dados sensíveis em Minha equipe

O contrato de "Minha equipe" não deve retornar telefone, email pessoal, métricas, risco, avaliações, notas, dados de pacientes ou contexto clínico.

Métrica verificável: testes de contrato devem verificar ausência desses campos na resposta.

#### RNF-04: Service role restrita

Nenhuma rota pública deve expor ou depender de `SUPABASE_SERVICE_ROLE_KEY` no cliente. Uso de service role deve permanecer em backend confiável e protegido por papel.

Métrica verificável: nenhum arquivo frontend deve referenciar service role key ou variáveis equivalentes.

### Confiabilidade e consistência

#### RNF-05: Aprovação transacional de troca

A aprovação de troca deve atualizar solicitação e slot na mesma transação, com rollback completo em caso de falha.

Métrica verificável: teste deve simular falha de elegibilidade e confirmar que `schedule_slots.doctor_id` não muda.

#### RNF-06: Idempotência em mutações críticas

Criação de vínculo, remoção de vínculo, aprovação e recusa de troca devem suportar retry sem duplicar efeitos.

Métrica verificável: repetir a mesma requisição com a mesma chave de idempotência deve produzir o mesmo resultado operacional.

#### RNF-07: Estados finais imutáveis

Solicitações em `approved`, `rejected` ou `cancelled` não devem retornar a `pending` nem mudar para outro estado final.

Métrica verificável: testes de rota e RPC devem cobrir tentativa de transição inválida.

### Performance

#### RNF-08: Evitar N mais 1 na fila de trocas

A fila `/manager/shift-swaps` deve buscar nomes, slot, equipe e setor em lote ou join controlado.

Métrica verificável: para N solicitações pendentes, a rota não deve fazer uma consulta adicional por solicitação para cada relacionamento.

#### RNF-09: Resposta de Minha equipe em tempo previsível

O endpoint de "Minha equipe" deve carregar equipes, composição e escala de hoje em consultas limitadas por `hospital_id`, vínculos ativos e data.

Métrica verificável: com índices em `doctor_team_assignments(hospital_id, doctor_id)`, `doctor_team_assignments(hospital_id, team_id)` e `schedule_slots(team_id, slot_date)`, a resposta deve permanecer abaixo de 1 segundo em ambiente de desenvolvimento com massa de dados típica do hospital.

#### RNF-10: Índices para filtros operacionais

Novas colunas e tabelas usadas em filtros devem ter índices adequados.

Métrica verificável: migrations devem incluir índice para `hospital_sectors(hospital_id, is_active)`, `hospital_teams(hospital_id, sector_id, is_active)`, `doctor_team_assignments(hospital_id, doctor_id, team_id)` e `schedule_slots(team_id, slot_date)`.

### Usabilidade

#### RNF-11: Fluxo de setores sem tela adicional

O gestor deve conseguir criar ou escolher setor sem sair do formulário de equipe.

Métrica verificável: teste ou revisão de UI deve confirmar ausência de rota dedicada de setores no MVP e presença do campo no formulário de equipe.

#### RNF-12: Legado sem equipe com mensagem explícita

Slots sem equipe devem gerar mensagem clara para gestor ou médico, sem falha genérica.

Métrica verificável: tentativa de troca em slot sem `team_id` deve retornar mensagem específica de classificação pendente.

#### RNF-13: Consistência visual com telas existentes

As telas `/manager/teams`, `/manager/schedule`, `/manager/shift-swaps` e `/my-team` devem seguir o padrão visual e de proteção já usado por `DashboardLayout`, componentes de tabela, cards e APIs normalizadas.

Métrica verificável: rotas protegidas devem redirecionar usuários sem papel adequado conforme comportamento atual de `ProtectedRoute` ou `DashboardLayout`.

### Manutenibilidade

#### RNF-14: Pydantic v2 e tipos sincronizados

Modelos backend devem usar padrões Pydantic v2 e os tipos frontend devem refletir os contratos de API.

Métrica verificável: nenhum modelo novo deve usar `parse_obj` ou `.dict()`; normalizadores frontend devem converter snake case para camel case.

#### RNF-15: Testes de contrato

A feature deve incluir testes automatizados cobrindo contratos de equipes, "Minha equipe", escala com `team_id` e troca por equipe.

Métrica verificável: novos testes devem seguir padrões de `backend/tests/test_team_contracts.py`, `backend/tests/test_shift_swap_routes.py` e testes frontend existentes.
