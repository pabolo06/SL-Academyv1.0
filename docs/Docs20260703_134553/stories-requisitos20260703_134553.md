# Stories e Requisitos: Gestor, Painel operacional e funcionalidades gerenciais

## Contexto do código existente analisado

A feature deve evoluir a área gerencial existente em `frontend/app/manager/*`, usando `DashboardLayout`, `Sidebar`, `Header`, `ProtectedRoute`, `useAuth` e clientes em `frontend/lib/api/*`. A nova rota principal é `/manager/cockpit`, sem substituir `/manager/dashboard` no MVP.

Contratos frontend de trilhas devem usar a API real em `frontend/lib/api/tracks.ts`, preservando `trackApi.getAll` como contrato de listagem.

No backend, os endpoints devem seguir o padrão de `backend/api/routes/*`, modelos Pydantic em `backend/models/*`, serviços em `backend/services/*` e registro no `backend/main.py`. Rotas gerenciais devem usar `require_role("manager")` ou validação explícita de `current_user["role"]`, sempre com isolamento por `current_user["hospital_id"]`.

O banco usa Supabase com migrations em `supabase/migrations`. As tabelas atuais relevantes são `profiles`, `tracks`, `lessons`, `questions`, `test_attempts`, `doubts`, `schedules`, `schedule_slots`, `shift_swap_requests`, `micro_learning_tasks` e `lesson_feedbacks`. Não há entidade de equipe gerencial no schema atual, então a feature requer migrations com RLS por `hospital_id`.

## User Stories

### Domínio: Cockpit gerencial por equipe

**US-01: Fila operacional de equipes**

Como gestor hospitalar, quero ver uma fila de equipes ordenada por prioridade operacional, para decidir onde atuar primeiro em risco educacional e engajamento.

Critérios de aceite:

- Dado um usuário com `role === "manager"`, quando acessar `/manager/cockpit`, então a tela deve renderizar dentro de `frontend/components/DashboardLayout.tsx` com `requiredRole="manager"`.
- Dado um usuário sem papel `manager`, quando tentar acessar `/manager/cockpit`, então `ProtectedRoute` deve impedir o acesso seguindo o comportamento atual de rotas gerenciais.
- A fila deve agrupar dados por equipe principal, não por médico como visão inicial.
- Cada item de equipe deve exibir classificação `Alto`, `Medio` ou `Baixo`.
- Cada item de equipe deve exibir pelo menos um fator visível quando houver risco maior que baixo, por exemplo `trilhas criticas atrasadas`, `duvidas com SLA estourado`, `baixo engajamento`, `queda no pos-teste`, `medicos inativos` ou `plantoes em risco`.
- A ordenação pode usar score interno, mas a UI não deve exibir pontuação numérica como métrica principal.
- O backend deve filtrar todos os dados por `current_user["hospital_id"]`.

**US-02: Ações rápidas na prioridade**

Como gestor hospitalar, quero executar ações a partir de cada prioridade da fila, para transformar sinais de risco em acompanhamento operacional.

Critérios de aceite:

- Cada item da fila deve oferecer links ou botões para abrir dossiê da equipe, ver médicos da equipe, ver trilhas relacionadas, ver dúvidas relacionadas e criar intervenção educacional.
- Quando uma prioridade estiver relacionada a dúvida pendente, a ação de dúvida deve navegar para a dúvida ou central gerencial de dúvidas existente em `/manager/doubts`.
- Quando uma prioridade estiver relacionada a trilha, a ação de trilha deve navegar para páginas existentes sob `/manager/tracks`.
- Quando uma prioridade estiver relacionada a escala, a ação deve navegar para `/manager/schedule` ou `/manager/rostering`, conforme a origem do sinal.
- As ações devem preservar o padrão de cliente API usado em `frontend/lib/api/client.ts`.

**US-03: Filtros operacionais do cockpit**

Como gestor hospitalar, quero filtrar o cockpit por risco, equipe, trilha, dúvida e exposição em escala, para focar em uma frente operacional específica.

Critérios de aceite:

- O filtro de risco deve aceitar somente `Alto`, `Medio`, `Baixo` ou todos.
- O filtro de equipe deve listar apenas equipes ativas do hospital do gestor.
- O filtro de trilha deve usar trilhas retornadas pelo contrato existente de `trackApi.getAll` em `frontend/lib/api/tracks.ts`.
- Filtros aplicados devem alterar a lista sem remover a proteção de `hospital_id` no backend.
- Quando nenhum registro corresponder aos filtros, a página deve exibir estado vazio mensurável, sem erro técnico.

### Domínio: Equipes hospitalares e vínculo médico equipe

**US-04: Cadastro manual de equipes**

Como gestor hospitalar, quero criar e manter equipes do meu hospital, para organizar a gestão educacional por grupos operacionais.

Critérios de aceite:

- O gestor deve conseguir criar equipe com nome obrigatório.
- A equipe criada deve receber `hospital_id` a partir da sessão do gestor, nunca do corpo da requisição.
- O gestor deve conseguir editar o nome de uma equipe do mesmo hospital.
- O gestor deve conseguir inativar uma equipe do mesmo hospital.
- O gestor deve conseguir reativar uma equipe inativa do mesmo hospital, preservando histórico, dossiês, intervenções e vínculos anteriores.
- Equipes inativas não devem aparecer como opção padrão para novos vínculos.
- Equipes inativas devem continuar disponíveis para histórico de dossiês, intervenções e vínculos anteriores.
- As migrations devem criar RLS para impedir leitura e escrita entre hospitais.

**US-05: Associação de médico a equipe principal**

Como gestor hospitalar, quero associar um médico existente a uma equipe principal, para alimentar filtros, dossiês, risco educacional e cockpit.

Critérios de aceite:

- O vínculo deve aceitar apenas usuários de `profiles` com `role = "doctor"` e `hospital_id` igual ao hospital do gestor.
- Um médico deve pertencer a no máximo uma equipe principal por hospital no MVP.
- O gestor deve conseguir alterar a equipe principal de um médico.
- O gestor deve conseguir remover o vínculo de equipe principal de um médico.
- A tela de equipe hospitalar existente em `frontend/app/manager/users/page.tsx` e `frontend/components/Users/UsersTable.tsx` deve exibir a equipe principal quando disponível.
- O contrato de `frontend/lib/api/hospital.ts` deve ser evoluído para ler e atualizar a equipe sem quebrar listagem, convite, edição e exclusão de usuários existentes.

**US-06: Gestão de equipes dentro da área de usuários**

Como gestor hospitalar, quero gerenciar equipes junto da equipe hospitalar, para não alternar entre ferramentas desconectadas.

Critérios de aceite:

- A navegação `Equipe Hospitalar` existente deve continuar acessível em `/manager/users`.
- A tela deve permitir listar equipes ativas e inativas do hospital.
- A tela deve permitir filtrar usuários por equipe principal.
- A tela deve manter filtros atuais por papel e busca textual.
- Operações de equipe devem usar endpoints gerenciais protegidos por `require_role("manager")`.

### Domínio: Dossiê gerencial de equipe e médico

**US-07: Dossiê de equipe**

Como gestor hospitalar, quero abrir um dossiê gerencial de uma equipe, para entender os sinais que explicam a prioridade e acompanhar ações.

Critérios de aceite:

- O dossiê deve ser acessível por rota separada sob `/manager`, por exemplo `/manager/teams/[teamId]`.
- O dossiê deve validar que a equipe pertence ao `hospital_id` do gestor.
- O dossiê deve exibir resumo de risco `Alto`, `Medio` ou `Baixo`.
- O dossiê deve exibir fatores de risco visíveis usados no cálculo.
- O dossiê deve listar médicos da equipe.
- O dossiê deve listar trilhas críticas ou atrasadas relacionadas à equipe.
- O dossiê deve listar dúvidas críticas ou com SLA estourado relacionadas à equipe.
- O dossiê deve listar intervenções abertas ou em andamento relacionadas à equipe.
- O dossiê deve exibir sinais de escala ou plantão quando existirem dados em `schedules` e `schedule_slots`.

**US-08: Dossiê individual de médico**

Como gestor hospitalar, quero abrir um dossiê individual de médico a partir de uma equipe, dúvida, trilha, intervenção ou busca, para investigar sinais específicos sem mudar a lente principal do cockpit.

Critérios de aceite:

- O dossiê deve ser uma rota separada sob `/manager`, por exemplo `/manager/doctors/[doctorId]`.
- O dossiê deve validar que o médico pertence ao `hospital_id` do gestor.
- O dossiê deve exibir equipe principal quando houver vínculo.
- O dossiê deve exibir trilhas, atrasos, dúvidas, engajamento ou inatividade, intervenções vinculadas e fatores individuais que impactam risco da equipe.
- O dossiê não deve sugerir conduta clínica, diagnóstico ou decisão de plantão.
- A navegação para o dossiê deve existir a partir do dossiê de equipe, cockpit, dúvidas, trilhas críticas, intervenções ou busca/filtro quando esses dados estiverem disponíveis.

### Domínio: Risco educacional explicável

**US-09: Classificação explicável de risco por equipe**

Como gestor hospitalar, quero ver risco educacional por equipe com explicações, para priorizar intervenções sem depender de uma caixa preta.

Critérios de aceite:

- O backend deve retornar `risk_level` com valores permitidos `Alto`, `Medio` ou `Baixo`.
- O backend deve retornar lista de fatores explicativos associados à equipe.
- O cálculo deve considerar atraso em trilhas, baixa conclusão, desempenho pre e pos-teste, dúvidas críticas ou recorrentes, baixo engajamento, inatividade e exposição em escala quando houver dados.
- A combinação de trilha crítica atrasada, plantão próximo e dúvida crítica recorrente deve classificar a equipe como `Alto`.
- Escala sozinha não deve elevar risco educacional sem outro sinal de fragilidade.
- O serviço deve poder manter score interno de 0 a 100 para ordenação, auditoria e debug, mas esse score não deve ser exibido como métrica principal da UI.

**US-10: Evidências por fator de risco**

Como gestor hospitalar, quero ver a evidência de cada fator de risco, para saber qual ação operacional faz sentido.

Critérios de aceite:

- Para fator de dúvida, o retorno deve indicar quantidade de dúvidas pendentes, críticas, recorrentes ou com SLA estourado.
- Para fator de trilha, o retorno deve indicar trilha, status de atraso ou baixa conclusão quando disponível.
- Para fator de teste, o retorno deve indicar se a evidência vem de pre teste, pos teste ou perguntas com maior erro.
- Para fator de escala, o retorno deve indicar médico ou equipe escalada e relação com lacuna educacional.
- A evidência deve omitir dados de outro hospital mesmo quando IDs forem enviados manualmente.

### Domínio: Central de dúvidas gerencial com SLA e criticidade

**US-11: SLA variável por criticidade**

Como gestor hospitalar, quero que dúvidas pendentes tenham SLA calculado por criticidade, para priorizar respostas sensíveis no tempo correto.

Critérios de aceite:

- Dúvida `Critica` deve vencer em 24 horas a partir de `created_at`.
- Dúvida `Alta` deve vencer em 48 horas a partir de `created_at`.
- Dúvida `Media` deve vencer em 72 horas a partir de `created_at`.
- Dúvida `Baixa` deve vencer em 7 dias a partir de `created_at`.
- Dúvida sem criticidade definida deve assumir `Media`.
- Dúvida com `status = "pending"` e prazo vencido deve aparecer como SLA estourado.
- Dúvida com `status = "answered"` não deve aparecer como SLA estourado.
- `operational_status` deve ser derivado e separado do status legado, com valores permitidos `Dentro do SLA`, `SLA estourado` e `Recorrente`.
- `operational_status` não deve substituir nem alterar os valores existentes `pending` e `answered`.
- A evolução deve preservar o status atual `pending` e `answered` de `backend/models/doubts.py`.

**US-12: Criticidade revisável de dúvidas**

Como gestor hospitalar, quero revisar a criticidade sugerida de uma dúvida, para manter controle humano sobre a prioridade operacional.

Critérios de aceite:

- A criticidade deve aceitar apenas `Critica`, `Alta`, `Media` ou `Baixa`.
- O gestor deve conseguir editar criticidade de dúvidas do próprio hospital.
- O backend deve rejeitar edição de criticidade quando a dúvida não pertencer ao hospital do gestor.
- Quando houver sugestão automática, a UI deve deixar claro que ela é revisável antes de ser usada como prioridade final.
- A edição de criticidade deve ser registrada sem alterar resposta, texto original ou status `pending/answered`.

**US-13: Recorrência e agrupamento de dúvidas**

Como gestor hospitalar, quero ver dúvidas recorrentes por equipe, trilha ou tema, para identificar falhas educacionais repetidas.

Critérios de aceite:

- A central gerencial deve exibir agrupamentos quando houver múltiplas dúvidas relacionadas por equipe, trilha ou tema.
- O agrupamento por equipe deve ser derivado de `doubts.profile_id` para o vínculo médico-equipe do hospital.
- O agrupamento por trilha deve ser derivado de `doubts.lesson_id` para `lessons.track_id`.
- O agrupamento por tema deve usar campo ou entidade nova revisável pelo gestor, não inferência textual frágil sem persistência.
- O agrupamento deve poder alimentar fator de risco da equipe.
- Dúvidas críticas recorrentes devem impactar risco mesmo quando algumas ainda estiverem dentro do SLA.
- O agrupamento não deve alterar o conteúdo original das dúvidas.
- A tela `/manager/doubts` deve manter capacidade atual de buscar, filtrar por trilha e separar pendentes de respondidas.
- O filtro gerencial por trilha deve usar contrato explícito de `track_id`; a UI não deve enviar `track.id` como `lesson_id`.

### Domínio: Trilhas com indicadores gerenciais

**US-14: Indicadores gerenciais de trilha**

Como gestor hospitalar, quero visualizar indicadores gerenciais por trilha, para identificar quais conteúdos exigem ação educacional.

Critérios de aceite:

- A visão gerencial de trilhas deve exibir conclusão, atraso, nota pre teste, nota pos teste, perguntas com maior erro e equipes ou médicos em risco quando houver dados.
- A página existente `frontend/app/manager/tracks/page.tsx` deve continuar permitindo CRUD de trilhas.
- A evolução deve reutilizar `trackApi`, `lessonApi`, `questionApi` e `testAttemptApi` quando aplicável.
- Indicadores devem ser calculados apenas com dados do hospital do gestor.
- Trilhas críticas ou atrasadas devem poder aparecer como fator de risco no cockpit e no dossiê.

**US-15: Ação a partir de trilha crítica**

Como gestor hospitalar, quero criar intervenção educacional a partir de uma trilha crítica, para tratar atrasos ou falhas recorrentes de aprendizagem.

Critérios de aceite:

- A ação deve preencher a trilha de origem na intervenção.
- A equipe deve continuar sendo obrigatória na intervenção.
- O gestor deve poder revisar título, descrição, equipe, médico opcional, prazo e origem antes de salvar.
- A intervenção criada deve aparecer no dossiê da equipe e na visão de intervenções.

### Domínio: Intervenções educacionais

**US-16: Registro de intervenção educacional**

Como gestor hospitalar, quero registrar uma intervenção educacional ligada a uma equipe, para acompanhar ações de melhoria de aprendizagem.

Critérios de aceite:

- Toda intervenção deve ter equipe obrigatória.
- A intervenção pode ter médico opcional, trilha opcional, dúvida opcional e fator de risco ou origem opcional.
- Status permitido deve ser `Aberta`, `Em andamento`, `Concluida` ou `Cancelada`.
- O responsável deve ser registrado quando informado.
- Prazo deve ser opcional.
- A intervenção deve receber `hospital_id` por relação com a equipe e validação da sessão, não por confiança no corpo da requisição.
- Intervenções devem ter RLS por hospital.

**US-17: Acompanhamento de intervenções**

Como gestor hospitalar, quero acompanhar intervenções por status e atraso, para saber o que está pendente, em execução ou finalizado.

Critérios de aceite:

- A UI deve listar intervenções abertas, em andamento, concluídas e canceladas.
- `Atrasada` deve ser estado derivado quando existir prazo vencido e status for `Aberta` ou `Em andamento`.
- O gestor deve conseguir alterar status de intervenção do próprio hospital.
- Ao concluir uma intervenção, deve ser possível registrar observação mínima de resultado quando o fluxo exigir fechamento.
- Intervenções devem aparecer no cockpit quando estiverem abertas ou atrasadas e no dossiê relacionado.

### Domínio: Escala conectada aos dados educacionais

**US-18: Prioridade por exposição em escala**

Como gestor hospitalar, quero que escala e lacunas educacionais sejam cruzadas no cockpit, para identificar equipes ou médicos escalados em contexto sensível com pendências de aprendizagem.

Critérios de aceite:

- O cálculo deve consultar `schedules` e `schedule_slots` respeitando `hospital_id`.
- Um plantão ou escala só deve elevar prioridade quando combinado com outro sinal, como trilha atrasada, dúvida crítica, baixo engajamento ou desempenho ruim.
- O cockpit deve exibir fator visível `plantoes em risco` ou equivalente quando essa combinação ocorrer.
- A feature não deve alterar regra atual de aprovação humana de trocas em `shift_swap_requests`.
- A feature deve aproveitar o vínculo existente de `required_track_id` em escala quando houver requisito educacional configurado.

### Domínio: IA de apoio gerencial

**US-19: Sugestão revisável de intervenção por IA**

Como gestor hospitalar, quero receber sugestão de intervenção educacional gerada por IA, para acelerar a criação de ações sem perder revisão humana.

Critérios de aceite:

- A sugestão pode ser iniciada a partir do cockpit, dúvida, trilha crítica ou dossiê.
- A IA deve retornar título, descrição, equipe sugerida, médico opcional, prazo opcional, origem e fatores usados.
- A sugestão deve abrir em modo de revisão, sem criar intervenção real automaticamente.
- A intervenção só deve ser criada após confirmação explícita do gestor. Usuário `admin` fica fora do MVP deste fluxo enquanto as rotas gerenciais permanecerem restritas a `require_role("manager")`.
- A sugestão não deve enviar mensagem para médico.
- A sugestão não deve indicar conduta clínica, diagnóstico, decisão de plantão ou decisão em simulação.

**US-20: Resumo gerencial de padrões**

Como gestor hospitalar, quero que a IA resuma dúvidas recorrentes e padrões de falha educacional por equipe ou tema, para identificar ações de reforço.

Critérios de aceite:

- O resumo deve ser restrito a dados do hospital do gestor.
- O resumo deve citar os fatores usados de forma textual e operacional.
- O resumo pode sugerir conteúdo, trilha, aula de reforço ou acompanhamento educacional.
- O resumo não deve ser exibido ao médico neste fluxo.
- O resumo deve reutilizar o padrão de rotas de IA existente em `backend/api/routes/ai.py` e serviços em `backend/services/ai_service.py` quando aplicável.

## Requisitos Funcionais

### Domínio: Cockpit gerencial

**RF-01: Criar rota frontend `/manager/cockpit`**

Relaciona US-01, US-02, US-03. Deve criar página em `frontend/app/manager/cockpit/page.tsx`, protegida por `DashboardLayout requiredRole="manager"`, consumindo cliente API novo ou evoluído em `frontend/lib/api`.

**RF-02: Criar endpoint gerencial de resumo do cockpit**

Relaciona US-01, US-02, US-03, US-09, US-18. Deve criar rota backend em `backend/api/routes`, registrada em `backend/main.py`, retornando equipes priorizadas, risco, fatores, contadores e ações disponíveis. A rota deve exigir `manager` e filtrar por `current_user["hospital_id"]`.

**RF-03: Atualizar navegação gerencial**

Relaciona US-01. Deve adicionar `/manager/cockpit` em `frontend/components/Sidebar.tsx`, `frontend/components/DashboardLayout.tsx` e título correspondente em `frontend/components/Header.tsx`, mantendo `/manager/dashboard` acessível.

**RF-04: Implementar filtros de cockpit**

Relaciona US-03. O endpoint e a UI devem suportar filtros por risco, equipe, trilha, dúvida e exposição em escala, com validação de IDs no hospital do gestor.

### Domínio: Equipes e vínculo

**RF-05: Criar migration de equipes**

Relaciona US-04. Deve criar tabela de equipes com `id`, `hospital_id`, `name`, `is_active`, `created_at`, `updated_at` e mecanismo de inativação/reativação ou soft delete compatível com padrões existentes, preservando histórico e vínculos anteriores. Deve incluir índices por `hospital_id` e políticas RLS.

**RF-06: Criar migration de vínculo médico equipe**

Relaciona US-05. Deve criar vínculo de médico com equipe principal, com restrição para no máximo uma equipe principal por médico no hospital. Deve validar integridade com `profiles` e equipes do mesmo hospital.

**RF-07: Criar modelos Pydantic de equipes**

Relaciona US-04, US-05, US-06. Deve adicionar modelos em `backend/models`, usando Pydantic v2 com `from_attributes = True` e sem `parse_obj` ou `dict`.

**RF-08: Criar rotas backend de equipes**

Relaciona US-04, US-05, US-06. Deve expor operações de listar, criar, atualizar, inativar, reativar e vincular médico a equipe, todas protegidas por `require_role("manager")`.

**RF-09: Evoluir usuários gerenciais com equipe principal**

Relaciona US-05, US-06. Deve evoluir `backend/api/routes/admin.py`, `frontend/lib/api/hospital.ts`, `frontend/types/index.ts` e `frontend/components/Users/UsersTable.tsx` para exibir e editar equipe principal sem quebrar operações atuais de convite, edição de papel, ponto focal e remoção.

### Domínio: Dossiês

**RF-10: Criar endpoint de dossiê de equipe**

Relaciona US-07, US-09, US-10, US-17, US-18. Deve retornar equipe, risco, fatores, médicos, trilhas críticas, dúvidas críticas ou com SLA estourado, intervenções e sinais de escala.

**RF-11: Criar página de dossiê de equipe**

Relaciona US-07. Deve criar rota frontend sob `/manager`, consumindo RF-10 e oferecendo navegação para médico, dúvida, trilha e intervenção.

**RF-12: Criar endpoint de dossiê de médico**

Relaciona US-08. Deve retornar equipe principal, trilhas, atrasos, dúvidas, engajamento ou inatividade, intervenções e fatores individuais. Deve validar `profiles.hospital_id`.

**RF-13: Criar página de dossiê de médico**

Relaciona US-08. Deve criar rota frontend sob `/manager`, acessível a partir de cockpit, dossiê de equipe, dúvidas, trilhas e intervenções quando houver links de origem.

### Domínio: Risco educacional

**RF-14: Criar serviço de risco educacional**

Relaciona US-09, US-10, US-18. Deve criar serviço em `backend/services`, calculando risco por equipe com base em `profiles`, vínculos de equipe, `tracks`, `lessons`, `test_attempts`, `doubts`, `schedules`, `schedule_slots`, `micro_learning_tasks` e `lesson_feedbacks` quando disponíveis.

**RF-15: Retornar fatores explicáveis**

Relaciona US-09, US-10. O serviço deve retornar fatores estruturados com tipo, severidade, texto visível e evidências mínimas para exibição no cockpit e dossiês.

**RF-16: Manter score interno opcional**

Relaciona US-09. O backend pode manter score interno `0-100` para ordenação, auditoria e debug. A UI principal deve exibir apenas `Alto`, `Medio` ou `Baixo`.

### Domínio: Dúvidas

**RF-17: Estender schema de dúvidas para criticidade e SLA**

Relaciona US-11, US-12, US-13. Deve adicionar campos ou entidades para criticidade, SLA calculável, recorrência, agrupamento, tema revisável, status operacional derivado e revisão humana de sugestão quando necessário, preservando `pending` e `answered`.

**RF-18: Evoluir modelos de dúvidas**

Relaciona US-11, US-12. Deve evoluir `backend/models/doubts.py` para incluir criticidade e metadados de SLA, mantendo validações de texto e resposta já existentes.

**RF-19: Evoluir rotas de dúvidas**

Relaciona US-11, US-12, US-13. Deve evoluir `backend/api/routes/doubts.py` para retornar criticidade, prazo, `operational_status` derivado, estado de SLA e agrupamento quando disponível, além de permitir revisão gerencial de criticidade. A listagem gerencial deve aceitar filtro por `track_id` e validar que a trilha pertence ao `hospital_id` do gestor.

**RF-20: Evoluir central gerencial de dúvidas**

Relaciona US-11, US-12, US-13. Deve evoluir `frontend/app/manager/doubts/page.tsx`, `frontend/components/DoubtCard.tsx`, `frontend/lib/api/doubt.ts` e `frontend/types/index.ts` para exibir SLA, criticidade, recorrência, `operational_status` derivado e revisão, preservando a separação atual entre pendentes e respondidas. O filtro de trilha deve enviar `track_id`, mantendo `lesson_id` apenas para filtros por aula quando existirem.

### Domínio: Trilhas

**RF-21: Criar agregados gerenciais de trilhas**

Relaciona US-14, US-15. Deve adicionar endpoint ou serviço que calcule conclusão, atraso, notas pre e pos, perguntas com maior erro e equipes ou médicos em risco por trilha.

**RF-22: Exibir indicadores gerenciais em trilhas**

Relaciona US-14. Deve evoluir páginas gerenciais de trilhas em `frontend/app/manager/tracks/*` para mostrar indicadores sem remover CRUD atual.

**RF-23: Criar ação de intervenção a partir de trilha**

Relaciona US-15. Deve permitir criar intervenção com trilha de origem e equipe obrigatória, reutilizando o fluxo de intervenções.

### Domínio: Intervenções

**RF-24: Criar migration de intervenções educacionais**

Relaciona US-16, US-17. Deve criar tabela de intervenções com `hospital_id`, `team_id` obrigatório, `doctor_id` opcional, `track_id` opcional, `doubt_id` opcional, origem ou fator de risco opcional, status, responsável, prazo, observação e timestamps.

**RF-25: Criar modelos e rotas de intervenções**

Relaciona US-16, US-17. Deve criar modelos em `backend/models` e rotas em `backend/api/routes`, protegidas por `require_role("manager")`, com validação de pertença ao hospital para equipe, médico, trilha e dúvida vinculados.

**RF-26: Criar UI de intervenções**

Relaciona US-16, US-17. Deve criar componentes ou páginas gerenciais para listar, criar, editar status e visualizar intervenções por equipe, médico, trilha, dúvida e cockpit.

**RF-27: Calcular estado derivado de atraso**

Relaciona US-17. Backend ou frontend deve derivar `Atrasada` quando `due_date` estiver vencido e status for `Aberta` ou `Em andamento`, sem persistir esse valor como status manual.

### Domínio: Escala

**RF-28: Integrar escala ao risco**

Relaciona US-18. O serviço de risco deve consultar `backend/api/routes/schedule.py` ou as tabelas `schedules` e `schedule_slots` para gerar fator de exposição quando houver lacuna educacional combinada com plantão.

**RF-29: Preservar regras atuais de escala e troca**

Relaciona US-18. A feature não deve alterar a validação de credenciamento `_validate_doctor_credentials`, a publicação de escala ou o fluxo de aprovação de trocas em `backend/api/routes/shift_swap.py`.

### Domínio: IA gerencial

**RF-30: Criar endpoint de sugestão de intervenção por IA**

Relaciona US-19. Deve criar ou evoluir rota em `backend/api/routes/ai.py`, protegida por `manager`, que retorna rascunho revisável sem mutação em banco. O fluxo deve seguir o padrão assíncrono existente de IA com HTTP 202, `task_id` e polling de status, salvo justificativa técnica explícita na SPEC.

**RF-31: Criar endpoint de resumo de padrões**

Relaciona US-20. Deve criar ou evoluir rota de IA para resumir dúvidas recorrentes e padrões de falha por equipe ou tema, restrita ao `hospital_id` do gestor. O fluxo deve seguir o padrão assíncrono existente de IA com HTTP 202, `task_id` e polling de status, salvo justificativa técnica explícita na SPEC.

**RF-32: Bloquear mutação direta por IA**

Relaciona US-19, US-20. Nenhuma chamada de IA deve criar intervenção, enviar mensagem para médico, alterar dúvida, alterar escala ou sugerir conduta clínica sem revisão e confirmação humana.

## Requisitos Não Funcionais

### Segurança

**RNF-01: Isolamento multi-tenant**

Todas as consultas, agregações, dossiês, equipes, intervenções, dúvidas, trilhas e sinais de escala devem ser filtrados por `hospital_id` do usuário autenticado. Quando `get_admin_db()` ou service role for usado, a aplicação deve validar `hospital_id` antes de consultar ou alterar dados.

**RNF-02: Autorização gerencial**

Todas as rotas de cockpit, equipes, dossiês gerenciais, intervenções, revisão de criticidade e IA gerencial devem exigir `role = "manager"` via `require_role("manager")` ou validação equivalente.

**RNF-03: RLS como defesa obrigatória**

Novas tabelas de equipes, vínculos e intervenções devem ter RLS habilitado e políticas por `public.user_hospital_id()`, seguindo o padrão das migrations existentes.

**RNF-04: Proteção de dados sensíveis**

Logs de risco, IA, dossiês, dúvidas e intervenções não devem expor secrets, tokens, emails completos ou conteúdo sensível desnecessário. Devem seguir o padrão de logs já usado em middleware e serviços.

**RNF-05: IA sem conduta clínica**

Respostas de IA neste fluxo devem ser limitadas a apoio educacional e gerencial. Não podem recomendar diagnóstico, tratamento, conduta médica, decisão de plantão ou ação direta sobre médicos.

### Performance

**RNF-06: Tempo de resposta do cockpit**

O endpoint principal do cockpit deve responder em até 2 segundos para um hospital com até 50 equipes, 500 médicos, 100 trilhas e 10.000 dúvidas ativas ou históricas recentes, salvo indisponibilidade externa do Supabase.

**RNF-07: Evitar N mais 1**

Serviços de cockpit, dossiês e trilhas devem buscar dados em lote sempre que possível, seguindo o cuidado já presente em rotas como `shift_swap.py` e `schedule.py`.

**RNF-08: Índices de agregação**

Migrations devem adicionar índices para consultas por `hospital_id`, `team_id`, `doctor_id`, `track_id`, `doubt_id`, `status`, `created_at`, `due_date` e campos usados em SLA ou ordenação.

**RNF-09: Cache controlado**

Agregados que não exigirem tempo real podem usar cache, mas dúvidas pendentes, SLA estourado e intervenções abertas devem refletir alterações em janela máxima de 60 segundos na UI.

### Usabilidade

**RNF-10: Unidade principal por equipe**

A UI do cockpit deve priorizar equipe como lente inicial. Médico individual deve aparecer como drill-down ou filtro alternativo, não como primeira ordenação padrão.

**RNF-11: Explicabilidade visível**

Toda classificação `Alto` ou `Medio` deve exibir fatores compreensíveis ao gestor. A UI não deve depender de score numérico sem explicação.

**RNF-12: Continuidade da navegação**

A feature deve manter rotas gerenciais existentes acessíveis: `/manager/dashboard`, `/manager/users`, `/manager/doubts`, `/manager/tracks`, `/manager/schedule`, `/manager/rostering` e `/manager/shift-swaps`.

**RNF-13: Estados de carregamento e erro**

Novas telas devem apresentar loading, estado vazio e erro recuperável, seguindo padrões já usados em `frontend/app/manager/doubts/page.tsx`, `frontend/app/manager/tracks/page.tsx` e `frontend/app/manager/schedule/page.tsx`.

### Confiabilidade e manutenção

**RNF-14: Testes de autorização e tenancy**

Testes backend devem cobrir acesso negado para não gestores e bloqueio de dados entre hospitais em cockpit, equipes, dossiês, intervenções e dúvidas evoluídas.

**RNF-15: Testes de cálculo de risco**

Testes devem cobrir risco alto por combinação de trilha crítica atrasada, plantão próximo e dúvida crítica recorrente, além de validar que escala isolada não eleva risco.

**RNF-16: Testes frontend do cockpit**

Testes frontend devem cobrir `/manager/cockpit` em carregamento, estado vazio, erro recuperável, links de ação, navegação para dossiês/dúvidas/trilhas/intervenções e bloqueio de acesso por role não gerencial.

**RNF-17: Compatibilidade com Pydantic v2**

Novos modelos devem usar padrões compatíveis com Pydantic v2, preferindo `model_validate`, `model_dump` e `from_attributes = True`.

**RNF-18: Compatibilidade com status existentes de dúvidas**

A evolução de dúvidas não deve quebrar o contrato atual `pending` e `answered`, usado por `backend/models/doubts.py`, `frontend/types/index.ts`, `frontend/components/Header.tsx` e `frontend/app/manager/doubts/page.tsx`.

**RNF-19: Migrações aplicáveis via Supabase CLI**

Todas as alterações de schema devem ser entregues em `supabase/migrations` e aplicáveis via Supabase CLI, sem instrução de alteração manual em banco.

**RNF-20: Idempotência operacional**

Operações de criação ou atualização de intervenções e vínculos devem evitar duplicidades em retentativas do frontend, especialmente quando o mesmo médico já tiver equipe principal.

**RNF-21: Auditoria mínima**

Alterações de criticidade, vínculo médico equipe, status de intervenção e criação de intervenção devem registrar usuário executor, timestamp e hospital, usando padrão de auditoria existente quando aplicável.
