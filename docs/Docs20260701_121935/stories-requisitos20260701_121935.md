# Stories e Requisitos: Oslo - IA Gestor e Limpeza de Fluxos Ativos

## Contexto do código existente

A feature atua sobre uma base já existente em FastAPI e Next.js 14. A autenticação protegida do backend passa por `backend/middleware/auth.py`, com sessão injetada em `request.state.session`, e autorização por papel via `require_role`. Os papéis técnicos existentes são `manager` e `doctor`.

Módulos relevantes identificados:

- `backend/api/routes/ai.py`: endpoints `/api/ai/assistant` e `/api/ai/task/{task_id}` já restritos a `manager` e com fluxo assíncrono por Celery.
- `backend/api/routes/cdss.py`: endpoints de CDSS já restritos a `manager`, retornando `task_id` e exigindo polling em `/api/cdss/tasks/{task_id}`.
- `backend/api/routes/watcher.py`: `POST`, `PATCH` e `DELETE` já são gerenciais, mas `GET /api/watcher/alerts` ainda usa apenas `get_current_user` e permite leitura por `doctor`.
- `backend/api/routes/occupational.py`: listagem de alertas e micro-learning ainda usa apenas `get_current_user`; scans e acknowledge validam papel manualmente.
- `backend/core/celery_app.py`: registra `tasks.watcher_tasks` e agenda `weekly-watcher` no Celery Beat.
- `backend/tasks/watcher_tasks.py`: mantém a tarefa `weekly_watcher` como infraestrutura reaproveitável.
- `backend/scripts/occupational_cron.py`: executa burnout e micro-learning para hospitais ativos via Railway Cron.
- `railway.cron.json`: configura `python scripts/occupational_cron.py` como rotina ativa.
- `frontend/components/DashboardLayout.tsx`: renderiza `AIAssistantButton` apenas para `manager` e monta navegação mobile por papel.
- `frontend/components/AIAssistant.tsx`: já usa polling em `/api/ai/task/{task_id}`, com limite de 30 tentativas a cada 1,5 s.
- `frontend/components/Header.tsx`: ainda contém títulos para `/cdss`, `/occupational` e `/watcher`.
- `frontend/components/Sidebar.tsx`: navegação desktop atual não promove CDSS, Watcher ou Saúde Ocupacional.
- `frontend/components/SystemHealthBanner.tsx`: menciona tarefas automáticas de `burnout` e `embeddings`.
- `frontend/app/cdss/page.tsx`: rota de médico existente com manutenção, mas ainda declarada como `requiredRole="doctor"` e contendo fluxo de CDSS.
- `frontend/app/manager/watcher/page.tsx` e `frontend/app/manager/occupational/page.tsx`: páginas de manutenção existentes.
- `frontend/lib/api/ai.ts`: `aiApi` já suporta task status de IA, mas `cdssApi.ask` ainda tipa retorno como `CdssResponse` síncrono apesar do backend retornar `TaskAccepted`.
- `frontend/lib/api/indicators.ts`: ainda expõe clientes `occupationalApi` e `watcherApi`.
- `frontend/lib/hooks/useDashboardRealtime.ts`: ainda referencia `burnout_alerts`.
- `frontend/middleware.ts`: protege rotas de UI por presença de sessão, mas não inclui `/cdss` entre rotas protegidas.

## User Stories

### Domínio: Assistente IA do Gestor

#### US-01: Acesso gerencial ao Assistente IA

Como gestor, quero acessar o Assistente IA global, para apoiar decisões de organização, treinamento e indicadores da equipe.

Critérios de aceite:

- Dado um usuário `manager` autenticado, quando qualquer página protegida for renderizada por `frontend/components/DashboardLayout.tsx`, então `AIAssistantButton` deve estar disponível.
- Dado um usuário `doctor` autenticado, quando qualquer página protegida for renderizada por `DashboardLayout.tsx`, então `AIAssistantButton` não deve ser renderizado.
- Dado um usuário `doctor`, quando chamar `POST /api/ai/assistant`, então o backend deve retornar HTTP 403 por meio de `require_role("manager")`.
- Dado um usuário `doctor`, quando chamar `GET /api/ai/task/{task_id}`, então o backend deve retornar HTTP 403 por meio de `require_role("manager")`.

#### US-02: Tratamento assíncrono do Assistente IA

Como gestor, quero ver estados claros enquanto o Assistente IA processa minha solicitação, para entender se a tarefa está aguardando, executando, concluída, falhou ou expirou.

Critérios de aceite:

- Dado que `POST /api/ai/assistant` retorna `task_id`, quando `AIAssistant.tsx` iniciar o polling, então deve consultar `GET /api/ai/task/{task_id}` com intervalo finito e limite máximo de tentativas até estado final ou timeout.
- Dado que o status retornado é `PENDING`, então a UI deve manter indicador de processamento claro, sem adicionar resposta final ao histórico local.
- Dado que o status retornado é `PROCESSING`, então a UI deve manter indicador de processamento claro, sem adicionar resposta final ao histórico local.
- Dado que o status retornado é `SUCCESS` com `result.response`, então a UI deve adicionar a mensagem do assistente ao histórico local.
- Dado que o status retornado é `FAILURE`, então a UI deve exibir mensagem de erro, encerrar o loading e devolver o texto enviado ao campo de input para reenvio, sem exigir manter a pergunta no histórico local.
- Dado que o polling excede o limite configurado, então a UI deve encerrar o loading, exibir mensagem de timeout e devolver o texto enviado ao campo de input para reenvio.
- Dado que o backend retorna `RETRY`, então a UI deve manter indicador de processamento claro e continuar o polling até o próximo status final ou timeout.

### Domínio: Remoção de CDSS Médico do Fluxo Ativo

#### US-03: Médico não acessa CDSS como produto ativo

Como médico, quero que a experiência ativa mostre apenas fluxos disponíveis para meu papel, para não entrar em um módulo de CDSS que não está ativo para médicos.

Critérios de aceite:

- Dado um usuário `doctor`, quando navegar pela sidebar desktop em `frontend/components/Sidebar.tsx`, então não deve existir item de navegação para CDSS.
- Dado um usuário `doctor`, quando abrir o drawer mobile montado em `DashboardLayout.tsx`, então não deve existir item de navegação para CDSS.
- Dado um usuário `doctor`, quando tentar acessar `/cdss` diretamente, então `frontend/middleware.ts` deve impedir a permanência nessa rota e redirecionar para `/dashboard`.
- Dado um usuário `doctor`, quando `/cdss` for avaliada como rota visual, então ela não deve permanecer como página médica neutra, página médica de manutenção ou rota livre.
- Dado um usuário `doctor`, quando acessar qualquer fluxo médico ativo, então nenhuma página médica deve expor chat de CDSS, perguntas sugeridas, campo de input de CDSS ou chamada ativa a `cdssApi.ask`.
- Dado um usuário `doctor`, quando chamar `POST /api/cdss/ask`, então o backend deve retornar HTTP 403.
- Dado um usuário `doctor`, quando chamar `GET /api/cdss/tasks/{task_id}`, então o backend deve retornar HTTP 403.

#### US-04: CDSS permanece como infraestrutura gerencial futura

Como gestor, quero que a infraestrutura técnica de CDSS continue disponível sem exposição médica ativa, para preservar capacidade futura sem contradizer o produto atual.

Critérios de aceite:

- `backend/api/routes/cdss.py` deve permanecer registrado em `backend/main.py`.
- Endpoints de CDSS devem continuar usando `require_role("manager")`.
- Operações de CDSS que usam dados hospitalares devem continuar usando `hospital_id` da sessão do usuário.
- Nenhuma migration nova de chat, histórico de conversas ou auditoria de decisões deve ser exigida por esta feature.
- O cliente frontend `cdssApi` não deve ser usado por página médica ativa.
- Qualquer exposição frontend futura de CDSS deve ser tratada como `manager-only` e não deve criar item de navegação médica.

### Domínio: Bloqueio de Watcher e Saúde Ocupacional para Doctor

#### US-05: Médico não acessa alertas do Watcher

Como médico, quero não ter acesso a alertas do Watcher, para que módulos fora do produto ativo não apareçam nem sejam consumíveis pelo meu papel.

Critérios de aceite:

- Dado um usuário `doctor`, quando chamar `GET /api/watcher/alerts`, então o backend deve retornar HTTP 403.
- Dado um usuário `manager`, quando chamar `GET /api/watcher/alerts`, então o backend pode retornar alertas do hospital do gestor, preservando filtros existentes de `track_id`, `source`, `severity` e `unread_only`.
- A alteração deve ser feita em `backend/api/routes/watcher.py` sem remover a rota do registro em `backend/main.py`.
- O acesso deve continuar filtrando por `hospital_id` da sessão e usando `get_db` para preservar RLS.
- A docstring e os comentários de `GET /api/watcher/alerts` devem ser atualizados para não prometer leitura por `doctor`.

#### US-06: Médico não acessa Saúde Ocupacional e Burnout

Como médico, quero não ter acesso a alertas de burnout nem tarefas de micro-learning ocupacional, para que fluxos fora do produto ativo não apareçam nem sejam consumíveis pelo meu papel.

Critérios de aceite:

- Dado um usuário `doctor`, quando chamar `GET /api/occupational/alerts`, então o backend deve retornar HTTP 403.
- Dado um usuário `doctor`, quando chamar `GET /api/occupational/micro-learning`, então o backend deve retornar HTTP 403.
- Dado um usuário `doctor`, quando chamar `PATCH /api/occupational/alerts/{alert_id}/acknowledge`, então o backend deve retornar HTTP 403.
- Dado um usuário `doctor`, quando chamar `POST /api/occupational/scan/burnout`, então o backend deve retornar HTTP 403.
- Dado um usuário `doctor`, quando chamar `POST /api/occupational/scan/micro-learning`, então o backend deve retornar HTTP 403.
- Dado um usuário `manager`, os endpoints podem permanecer acessíveis como infraestrutura, sempre filtrados pelo `hospital_id` da sessão.
- Todas as rotas atuais declaradas em `backend/api/routes/occupational.py` devem negar `doctor`, preferencialmente usando `require_role("manager")` ou validação centralizada equivalente no router.
- A alteração deve ocorrer em `backend/api/routes/occupational.py` sem apagar services, migrations ou script de cron.

### Domínio: Limpeza de Navegação, Header, Notificações e Dashboard

#### US-07: Fluxos antigos deixam de ser promovidos na navegação

Como usuário autenticado, quero ver apenas fluxos ativos na navegação, para não acessar módulos em manutenção ou fora do escopo atual.

Critérios de aceite:

- `frontend/components/Sidebar.tsx` não deve conter item para CDSS, Watcher ou Saúde Ocupacional em `doctorNav` nem em `managerNav`.
- Os itens do drawer mobile em `DashboardLayout.tsx` não devem conter CDSS, Watcher ou Saúde Ocupacional em `doctorItems` nem em `managerItems`.
- A navegação de gestor deve manter apenas fluxos ativos existentes, como dashboard, trilhas, dúvidas, escala, trocas, rostering e usuários.
- A navegação de médico deve manter apenas fluxos ativos existentes, como dashboard, trilhas, plantões, troca de plantão e dúvidas.

#### US-08: Header não apresenta módulos fora do fluxo ativo

Como usuário autenticado, quero que o cabeçalho não nomeie módulos desativados como páginas ativas, para evitar percepção de funcionalidade disponível.

Critérios de aceite:

- `frontend/components/Header.tsx` deve deixar de retornar títulos específicos para `/cdss`, `/occupational` e `/watcher`.
- A contagem e o dropdown de notificações do header devem permanecer restritos a dúvidas pendentes de gestor.
- O header não deve buscar alertas de Watcher, burnout ou micro-learning.
- A alteração não deve afetar títulos existentes para dashboard, trilhas, dúvidas, escalas, rostering e usuários.

#### US-09: Banner de saúde do sistema não promove burnout como tarefa ativa

Como gestor, quero que alertas de infraestrutura falem apenas de processamento relevante, para não apresentar burnout como rotina ativa.

Critérios de aceite:

- `frontend/components/SystemHealthBanner.tsx` não deve mencionar `burnout` como tarefa automática parada.
- O banner pode continuar indicando indisponibilidade de workers Celery.
- O texto deve permanecer acionado apenas quando `/api/healthz/worker` falhar em produção.
- A alteração não deve remover o polling existente de saúde do worker.

#### US-10: Dashboard e realtime não promovem burnout, Watcher ou CDSS médico

Como usuário autenticado, quero que dashboards e atualizações em tempo real não tragam sinais de fluxos removidos, para manter a experiência ativa consistente.

Critérios de aceite:

- Páginas de dashboard médico e gestor não devem adicionar cards, KPIs ou chamadas ativas para Watcher, Saúde Ocupacional/Burnout ou CDSS médico.
- `frontend/lib/hooks/useDashboardRealtime.ts` não deve assinar `burnout_alerts` como fonte ativa de dashboard.
- A validação deve incluir busca explícita no frontend por usos ativos de `occupationalApi`, `watcherApi`, links, títulos, cards, KPIs, notificações e chamadas de API relacionadas a Watcher, Saúde Ocupacional/Burnout ou CDSS médico.
- Nenhum card ou KPI novo deve ser criado para Simulações Críticas ou Dashboard de Qualidade nesta feature.
- A agenda visual em `frontend/app/manager/schedule/page.tsx` deve continuar sem exibir Saúde Ocupacional.

### Domínio: Desativação de Jobs Automáticos

#### US-11: Watcher deixa de executar automaticamente no Celery Beat

Como gestor de plataforma, quero que o Watcher deixe de rodar automaticamente, para que infraestrutura fora do produto ativo não gere alertas ou consumo operacional.

Critérios de aceite:

- `backend/core/celery_app.py` não deve agendar `weekly-watcher` em `celery_app.conf.beat_schedule`.
- A tarefa `weekly_watcher` pode permanecer em `backend/tasks/watcher_tasks.py` como infraestrutura reaproveitável.
- `tasks.watcher_tasks` deve permanecer em `celery_app.conf.include` quando necessário para preservar infraestrutura reaproveitável; a feature remove apenas o agendamento automático `weekly-watcher`.
- O registro de tasks de IA em `backend/core/celery_app.py` deve continuar funcionando.
- A remoção do agendamento não deve apagar migrations, services ou rotas do Watcher.

#### US-12: Cron operacional de Occupational deixa de ser rotina ativa de deploy

Como gestor de plataforma, quero que o cron ocupacional deixe de rodar em Railway, para que burnout e micro-learning não sejam processados automaticamente como produto ativo.

Critérios de aceite:

- A configuração de cron em Railway deve ser removida ou desativada para que `python scripts/occupational_cron.py` não seja executado como rotina ativa de deploy.
- Se `railway.cron.json` permanecer no repositório, ele não deve conter `deploy.startCommand` apontando para `python scripts/occupational_cron.py`.
- `backend/scripts/occupational_cron.py` pode permanecer no repositório como infraestrutura arquivada.
- Nenhuma rotina automática deve executar `burnout_analyzer.analyze_hospital` ou `micro_learning_service.generate_tasks` por deploy cron nesta feature.
- A alteração não deve impactar o deploy principal do backend nem o worker Celery.

### Domínio: Contratos e Testes

#### US-13: Contratos frontend/backend refletem fluxo assíncrono

Como desenvolvedor do produto, quero que os clientes TypeScript representem corretamente os contratos assíncronos de IA e CDSS, para evitar UI que espera resposta síncrona.

Critérios de aceite:

- `frontend/types/index.ts` deve ter tipos compatíveis com respostas de tarefa aceita e status de tarefa para CDSS, equivalentes ao contrato de `backend/api/routes/cdss.py`.
- `frontend/lib/api/ai.ts` deve tratar `cdssApi.ask` como retorno de `task_id`, não como `CdssResponse` direto.
- Se CDSS não estiver em fluxo ativo médico, nenhuma página médica deve depender de resposta síncrona de `cdssApi.ask`.
- O ajuste de contrato TypeScript de CDSS não deve criar nova UI gerencial de CDSS nesta feature.
- `aiApi.getTask` deve continuar compatível com `AiTaskStatus` usado por `AIAssistant.tsx`.

#### US-14: Cobertura mínima de regressão para bloqueio por papel

Como mantenedor, quero testes que protejam as restrições de papel desta feature, para evitar retorno acidental de fluxos antigos para médicos.

Critérios de aceite:

- Deve haver teste backend verificando que `doctor` recebe HTTP 403 em `GET /api/watcher/alerts`.
- Deve haver teste backend verificando que `doctor` recebe HTTP 403 em `GET /api/occupational/alerts`.
- Deve haver teste backend verificando que `doctor` recebe HTTP 403 em `GET /api/occupational/micro-learning`.
- Deve haver teste frontend automatizado garantindo que `AIAssistantButton` não é renderizado para `doctor` em `DashboardLayout.tsx`; se teste direto não for viável, deve haver evidência reproduzível com comando documentado, como typecheck/lint mais busca automatizada pelo padrão de renderização condicional.
- Deve haver teste frontend automatizado garantindo que navegação não contém CDSS, Watcher ou Saúde Ocupacional; se teste direto não for viável, deve haver evidência reproduzível com comando documentado, como busca automatizada por links e labels proibidos em componentes de navegação.

## Requisitos Funcionais

### Domínio: Assistente IA do Gestor

#### RF-01: Renderização do botão global de IA apenas para gestores

O sistema deve renderizar `AIAssistantButton` em `frontend/components/DashboardLayout.tsx` apenas quando `user.role === "manager"`.

User stories relacionadas: US-01.

Integração com código existente: manter o padrão atual de `useAuth` e renderização condicional já presente em `DashboardLayout.tsx`.

#### RF-02: Bloqueio backend do Assistente IA para médicos

O backend deve manter `POST /api/ai/assistant` e `GET /api/ai/task/{task_id}` protegidos por `require_role("manager")`.

User stories relacionadas: US-01.

Integração com código existente: preservar `backend/api/routes/ai.py`, `backend/middleware/auth.py` e `utils.celery_status.poll_task`.

#### RF-03: Polling completo de estados do Assistente IA

O frontend deve tratar os estados `PENDING`, `PROCESSING`, `SUCCESS`, `FAILURE`, `RETRY` e timeout no componente `frontend/components/AIAssistant.tsx`, com indicador intermediário claro, intervalo finito, limite máximo de tentativas e encerramento explícito de loading em falha ou timeout.

User stories relacionadas: US-02.

Integração com código existente: usar `aiApi.getTask`, preservar o fluxo assíncrono com `task_id` e devolver o texto enviado ao input para reenvio em `FAILURE` ou timeout, sem exigir manter a pergunta no histórico local.

### Domínio: CDSS

#### RF-04: Remoção do CDSS médico como fluxo ativo

O sistema não deve expor chat, chamadas ativas, rota visual livre ou navegação de CDSS para usuários `doctor`. A rota `/cdss` deve ser protegida no `frontend/middleware.ts` para redirecionar `doctor` para `/dashboard`, removendo CDSS do fluxo médico ativo.

User stories relacionadas: US-03.

Integração com código existente: revisar `frontend/app/cdss/page.tsx`, `frontend/components/Sidebar.tsx`, `DashboardLayout.tsx` e `frontend/middleware.ts`; se houver preservação de acesso frontend futuro para CDSS, ele deve ser `manager-only` e sem item de navegação médica.

#### RF-05: Preservação do CDSS como infraestrutura gerencial

O backend deve manter rotas de CDSS registradas e restritas a `manager`, sem criar novo papel `admin`.

User stories relacionadas: US-04.

Integração com código existente: preservar `backend/api/routes/cdss.py`, `backend/main.py`, `services/cdss_service.py` e `tasks/ai_tasks.py`.

#### RF-06: Contrato assíncrono de CDSS no frontend

O cliente TypeScript de CDSS deve representar `TaskAccepted` e polling de task quando houver uso frontend futuro, sem criar UI gerencial nova nesta feature.

User stories relacionadas: US-04, US-13.

Integração com código existente: ajustar `frontend/lib/api/ai.ts` e `frontend/types/index.ts` para alinhar com `backend/api/routes/cdss.py`, mantendo CDSS fora do fluxo médico ativo.

### Domínio: Watcher

#### RF-07: Restrição de listagem de alertas Watcher a gestores

`GET /api/watcher/alerts` deve exigir `require_role("manager")`, e a docstring/comentário da rota não deve prometer leitura por `doctor`.

User stories relacionadas: US-05.

Integração com código existente: alterar `backend/api/routes/watcher.py` mantendo filtros existentes, uso de `get_db` e documentação interna coerente com acesso apenas gerencial.

#### RF-08: Preservação da infraestrutura Watcher

Rotas, service, task e migrations de Watcher devem permanecer no repositório, sem remoção destrutiva.

User stories relacionadas: US-04, US-05, US-11.

Integração com código existente: preservar `services/scrapling_watcher.py`, `tasks/watcher_tasks.py`, `supabase/migrations/013_clinical_alerts.sql` e registro de router em `backend/main.py`.

### Domínio: Saúde Ocupacional e Burnout

#### RF-09: Restrição de todas as rotas Occupational a gestores

Todas as rotas atuais em `backend/api/routes/occupational.py` devem negar acesso a `doctor`.

User stories relacionadas: US-06.

Integração com código existente: preferir `require_role("manager")` ou validação equivalente centralizada aplicada a todas as rotas atuais do router, usando sessão do backend e `hospital_id` do gestor.

#### RF-10: Preservação da infraestrutura Occupational

Services, migrations, tipos e script de Occupational devem permanecer disponíveis como infraestrutura reaproveitável, sem promoção na experiência ativa.

User stories relacionadas: US-06, US-12.

Integração com código existente: preservar `services/burnout_analyzer.py`, `services/micro_learning_service.py`, `backend/scripts/occupational_cron.py` e `supabase/migrations/015_occupational_health.sql`.

### Domínio: Navegação e Interface

#### RF-11: Navegação desktop e mobile sem fluxos desativados

O sistema não deve listar CDSS, Watcher ou Saúde Ocupacional em sidebars, drawers ou menus globais.

User stories relacionadas: US-07.

Integração com código existente: validar `frontend/components/Sidebar.tsx` e `frontend/components/DashboardLayout.tsx`; os itens mobile são definidos em `DashboardLayout.tsx`, enquanto `frontend/components/MobileDrawer.tsx` apenas renderiza os itens recebidos.

#### RF-12: Header sem títulos de módulos desativados

`frontend/components/Header.tsx` deve remover títulos específicos para `/cdss`, `/watcher` e `/occupational`.

User stories relacionadas: US-08.

Integração com código existente: manter notificações de dúvidas e títulos de fluxos ativos.

#### RF-13: Banner de saúde sem menção a burnout

`SystemHealthBanner.tsx` deve manter alerta de worker indisponível sem citar burnout como rotina ativa.

User stories relacionadas: US-09.

Integração com código existente: preservar chamada a `/api/healthz/worker` e comportamento de dismiss.

#### RF-14: Realtime e dashboards sem burnout ativo

O frontend não deve assinar ou exibir `burnout_alerts` como fluxo ativo em dashboard.

User stories relacionadas: US-10.

Integração com código existente: revisar `frontend/lib/hooks/useDashboardRealtime.ts` e páginas `frontend/app/dashboard/page.tsx` e `frontend/app/manager/dashboard/page.tsx`.

### Domínio: Jobs e Deploy

#### RF-15: Desativação do agendamento weekly-watcher

`backend/core/celery_app.py` deve deixar de configurar `weekly-watcher` no Celery Beat.

User stories relacionadas: US-11.

Integração com código existente: manter Celery configurado para tasks de IA, preservar `tasks.watcher_tasks` no include quando necessário e remover apenas o agendamento `weekly-watcher`.

#### RF-16: Desativação do Railway Cron ocupacional

`railway.cron.json` deve deixar de iniciar `python scripts/occupational_cron.py` como rotina ativa, removendo ou desativando a configuração de cron sem apagar `backend/scripts/occupational_cron.py`.

User stories relacionadas: US-12.

Integração com código existente: não apagar `backend/scripts/occupational_cron.py`.

### Domínio: Testes e Validação

#### RF-17: Testes de autorização por papel

O backend deve ter testes cobrindo bloqueio de Watcher e Occupational para `doctor`.

User stories relacionadas: US-14.

Integração com código existente: adicionar ou ajustar testes em `backend/tests`, seguindo padrões de pytest já usados no projeto.

#### RF-18: Testes ou verificações de UI para fluxos ocultos

O frontend deve ter teste automatizado para garantir ausência de IA global para `doctor` e ausência de navegação para fluxos desativados. Quando teste direto não for viável, a validação deve produzir evidência reproduzível com comandos documentados.

User stories relacionadas: US-01, US-07, US-14.

Integração com código existente: usar Jest ou Playwright conforme padrões existentes em `frontend/__tests__` e `frontend/e2e`; para evidência reproduzível sem teste direto, documentar comandos de lint/typecheck e buscas automatizadas executadas.

## Requisitos Não Funcionais

### Segurança

#### RNF-01: Autorização server-side obrigatória

Todas as restrições de papel devem ser aplicadas no backend, não apenas por ocultação de UI. Endpoints de IA, CDSS, Watcher e Occupational devem retornar HTTP 403 para `doctor` quando estiverem fora do papel permitido.

Métrica verificável: chamadas autenticadas como `doctor` para rotas protegidas retornam 403 em testes automatizados.

#### RNF-02: Isolamento multi-tenant

Toda consulta ou mutação que leia dados hospitalares deve continuar usando `hospital_id` da sessão autenticada e `get_db` quando aplicável, preservando RLS do Supabase.

Métrica verificável: nenhuma rota alterada deve aceitar `hospital_id` do corpo da requisição para definir escopo de dados hospitalares.

#### RNF-03: Não exposição de secrets

Nenhuma alteração deve expor `SUPABASE_SERVICE_ROLE_KEY`, tokens, emails completos em logs novos ou chaves de API no frontend.

Métrica verificável: busca por chaves conhecidas ou variáveis sensíveis nos arquivos alterados não encontra valor literal de secret.

### Confiabilidade

#### RNF-04: Sem remoção destrutiva de infraestrutura

Services, migrations, tasks e rotas de CDSS, Watcher e Occupational devem permanecer no repositório quando a remoção não for necessária para tirar o fluxo ativo.

Métrica verificável: `backend/main.py` continua importando e registrando routers relevantes, salvo decisão explícita futura fora desta feature, e nenhuma migration nova de chat, histórico de conversas ou auditoria de decisões é exigida por esta feature.

#### RNF-05: Jobs automáticos desativados sem quebrar worker

A desativação de `weekly-watcher` e do cron ocupacional não deve impedir inicialização do worker Celery nem execução de tasks de IA.

Métrica verificável: import de `backend/core/celery_app.py` deve concluir sem erro e tasks de IA permanecem registradas.

#### RNF-06: Degradação clara em tarefas assíncronas

O Assistente IA deve exibir erro claro em `FAILURE` ou timeout, sem manter loading infinito.

Métrica verificável: timeout do polling ocorre após o limite configurado e resulta em mensagem de erro visível ao usuário.

### Usabilidade

#### RNF-07: Experiência ativa sem módulos contraditórios

Usuários não devem ver links, cards, KPIs, notificações, títulos, textos de manutenção médica ou chamadas de API que promovam CDSS médico, Watcher ou Saúde Ocupacional/Burnout como funcionalidades ativas.

Métrica verificável: busca documentada no frontend por `/cdss`, `/manager/watcher`, `/manager/occupational`, `occupationalApi`, `watcherApi`, `burnout`, `burnout_alerts`, títulos, cards, KPIs, notificações e chamadas de API não encontra promoção ativa desses fluxos em navegação global, dashboard, header ou páginas médicas.

#### RNF-08: Sem criação de novo papel ou novo modelo de permissão

A feature deve usar apenas os papéis existentes `manager` e `doctor`.

Métrica verificável: não há referências a um novo papel técnico `admin` em tipos, validações ou payloads criados por esta feature.

### Performance

#### RNF-09: Menos carga automática em serviços externos

A desativação de jobs automáticos deve eliminar execuções recorrentes de Watcher, burnout e micro-learning que não fazem parte do produto ativo.

Métrica verificável: Celery Beat não contém `weekly-watcher` e Railway Cron não inicia `occupational_cron.py`.

#### RNF-10: Polling controlado do Assistente IA

O polling do Assistente IA deve manter intervalo e limite finito para evitar excesso de requisições.

Métrica verificável: `AIAssistant.tsx` mantém limite de tentativas e intervalo definido, sem loop infinito, e encerra loading em `FAILURE` ou timeout.

### Manutenibilidade

#### RNF-11: Alinhamento de contratos TypeScript e FastAPI

Tipos frontend devem refletir os contratos reais retornados pelo backend para IA e CDSS assíncronos.

Métrica verificável: o typecheck TypeScript não reporta erro de tipo nos arquivos alterados.

#### RNF-12: Validação automatizada proporcional ao risco

As alterações devem ser acompanhadas de lint, typecheck e testes relevantes quando viável, além de buscas automatizadas documentadas para fluxos removidos quando teste UI direto não for viável.

Métrica verificável: executar, no mínimo, lint dos arquivos alterados, typecheck frontend quando houver alteração TypeScript, testes backend direcionados para rotas de autorização e comandos de busca documentados para confirmar ausência de promoção ativa de Watcher, Occupational/Burnout e CDSS médico.
