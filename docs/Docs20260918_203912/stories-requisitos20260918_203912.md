# Histórias de Usuário e Requisitos: lançamento de sobreaviso por turno

## Contexto e aderência ao código existente

Esta feature estende o lançamento de sobreaviso já existente, sem transformar sobreaviso em plantão. Hoje, a tela [frontend/app/manager/on-call/page.tsx](../../frontend/app/manager/on-call/page.tsx) permite ao gestor criar uma atribuição individual com período livre. O cliente `onCallApi`, em [frontend/lib/api/on_call.ts](../../frontend/lib/api/on_call.ts), envia a criação para `POST /api/on-call/assignments`.

No backend, [backend/api/routes/on_call.py](../../backend/api/routes/on_call.py) restringe escritas a gestores e encaminha a criação para `OnCallService.create_assignment`, em [backend/services/on_call_service.py](../../backend/services/on_call_service.py). O serviço deriva a especialidade do contato, valida que o contato pertence ao hospital autenticado e persiste em `on_call_assignments`. A migration [supabase/migrations/065_on_call_roster.sql](../../supabase/migrations/065_on_call_roster.sql) mantém `starts_at` e `ends_at` como período livre, permite sobreposições e aplica RLS por `hospital_id`.

Os turnos hospitalares existentes são a fonte dos horários. `GET /api/schedule/shifts`, definido em [backend/api/routes/schedule.py](../../backend/api/routes/schedule.py), usa `ShiftService.list_shifts`, em [backend/services/shift_service.py](../../backend/services/shift_service.py), que ordena por `position`. No cliente, [frontend/lib/api/shifts.ts](../../frontend/lib/api/shifts.ts) normaliza `start_time` e `end_time` para `startTime` e `endTime`. A migration [supabase/migrations/059_hospital_shifts.sql](../../supabase/migrations/059_hospital_shifts.sql) define que `end_time` menor que `start_time` indica cruzamento de meia-noite.

Arquivos e módulos diretamente impactados:

* `frontend/app/manager/on-call/page.tsx`: interface de lançamento em lote e manutenção do lançamento por período livre.
* `frontend/lib/api/on_call.ts`: contrato do cliente para a operação de lançamento em lote.
* `frontend/lib/api/shifts.ts`: leitura e normalização dos turnos configurados, reutilizada pela tela de sobreaviso.
* `backend/api/routes/on_call.py`, `backend/models/on_call.py` e `backend/services/on_call_service.py`: contrato, validações e persistência em lote.
* `backend/tests/test_on_call_service.py` e testes de frontend correspondentes: cobertura dos novos cenários de lote, horários e isolamento de tenant.

Fora de escopo: alterações em `frontend/app/on-call/page.tsx`, `schedule_slots`, `shift_swap`, faturamento, importação de planilha, painel mensal panorâmico e refatoração de responsividade.

## User stories

### Domínio: composição do lançamento por turno

### US-01: consultar turnos ativos do hospital

Como gestor hospitalar, quero visualizar os turnos ativos configurados para o meu hospital ao preparar o sobreaviso, para selecionar blocos com os horários já adotados pela instituição.

Componentes e módulos relacionados: `frontend/app/manager/on-call/page.tsx`, `frontend/lib/api/shifts.ts`, `GET /api/schedule/shifts` e `ShiftService.list_shifts`.

Critérios de aceite:

* A tela de gestão de sobreaviso consulta os turnos pelo cliente já existente `shiftsApi.listShifts`.
* A lista exibida contém apenas registros ativos de `hospital_shifts` disponíveis para o usuário autenticado.
* Os turnos são apresentados na ordem crescente de `position` retornada pelo endpoint.
* Cada turno disponível para seleção identifica ao menos seu rótulo, horário inicial e horário final.
* A interface não mantém uma lista própria de turnos nem usa horários fixos para formar os lançamentos.
* Quando o hospital não tiver turnos ativos, a tela explica que não há turnos configurados e mantém visível o caminho de lançamento individual por período livre.

### US-02: selecionar contato, dias e turnos

Como gestor hospitalar, quero escolher um contato, um ou mais dias e um ou mais turnos, para preparar vários sobreavisos do mesmo contato de uma vez.

Componentes e módulos relacionados: formulário de escala em `frontend/app/manager/on-call/page.tsx`, contatos carregados por `onCallApi.getContacts` e turnos normalizados por `frontend/lib/api/shifts.ts`.

Critérios de aceite:

* O gestor consegue selecionar um contato existente da lista de contatos de sobreaviso do seu hospital.
* O formulário permite selecionar um ou mais dias e um ou mais turnos ativos.
* A confirmação de lote é bloqueada enquanto não houver contato, ao menos um dia e ao menos um turno selecionados.
* A escolha de turno não altera o contato nem a especialidade do contato selecionado.
* O formulário individual de período livre continua disponível para lançamentos de 24 horas e blocos de fim de semana.

### US-03: revisar a quantidade de lançamentos

Como gestor hospitalar, quero ver quantos lançamentos serão criados antes de confirmar, para conferir o impacto da minha seleção.

Componentes e módulos relacionados: estado e formulário de `frontend/app/manager/on-call/page.tsx`.

Critérios de aceite:

* Antes da confirmação, a tela mostra a quantidade de combinações entre os dias e os turnos selecionados.
* Junto à quantidade de combinações, a tela mostra o limite máximo configurado para uma requisição de lote antes do envio.
* A quantidade exibida é igual ao número de atribuições que a solicitação de lote contém.
* Ao incluir ou remover um dia ou turno, a quantidade é recalculada antes da confirmação.
* A contagem não depende de consulta a `schedule_slots`, `shift_swap` ou faturamento.

### Domínio: conversão e persistência do lote

### US-04: derivar períodos a partir dos turnos

Como gestor hospitalar, quero que cada combinação de dia e turno seja convertida em início e fim corretos, para que a escala de sobreaviso represente os horários configurados pelo hospital.

Componentes e módulos relacionados: dados normalizados de `frontend/lib/api/shifts.ts`, modelos de turnos em `backend/models/shifts.py`, criação de atribuições em `backend/models/on_call.py` e `backend/services/on_call_service.py`.

Critérios de aceite:

* Para cada combinação selecionada, o `starts_at` é formado pela data escolhida e pelo `start_time` do turno.
* Para cada combinação selecionada, o `ends_at` é formado pela data escolhida e pelo `end_time` do turno quando `end_time` é posterior a `start_time`.
* Quando `end_time` é anterior a `start_time`, o `ends_at` é formado no dia seguinte ao dia selecionado.
* Os timestamps são derivados no backend no fuso configurado do hospital; `America/Sao_Paulo` é usado somente como fallback quando o fuso não puder ser obtido ou for inválido.
* Cada período derivado atende à regra já existente `ends_at > starts_at`.

### US-05: confirmar lançamento em lote

Como gestor hospitalar, quero confirmar um lançamento em lote, para criar todas as atribuições correspondentes às combinações que revisei.

Componentes e módulos relacionados: extensão de `onCallApi` em `frontend/lib/api/on_call.ts`, rota em `backend/api/routes/on_call.py` e serviço em `backend/services/on_call_service.py`.

Critérios de aceite:

* A confirmação envia somente `contact_id`, datas no formato `YYYY-MM-DD` e IDs dos turnos selecionados; não envia `starts_at`, `ends_at`, `start_time` ou `end_time` derivados pelo cliente.
* O backend relê cada turno ativo no escopo do hospital autenticado, deriva os períodos a partir desses registros e rejeita IDs inexistentes, inativos ou de outro hospital.
* O backend cria atomica e integralmente uma atribuição em `on_call_assignments` para cada combinação enviada ou não cria nenhuma atribuição do lote.
* Antes da persistência, o backend valida a quantidade de combinações contra um limite máximo configurado. Quando o limite for excedido, a operação é rejeitada sem criar registros e retorna erro claro contendo a quantidade solicitada e o máximo permitido.
* Cada registro criado armazena o `contact_id` escolhido, a `specialty_id` derivada desse contato, `starts_at`, `ends_at` e o `hospital_id` do usuário autenticado.
* A resposta da operação informa `created_count`, igual à quantidade de combinações da prévia, permitindo à tela confirmar a conclusão e recarregar a escala exibida.
* Em erro de validação ou persistência, a interface informa a falha e preserva as seleções do gestor para correção e novo envio, sem apresentar resultados parciais.
* Sobreposições com atribuições já existentes não impedem a criação do lote.

### Domínio: segurança e compatibilidade do domínio

### US-06: preservar as validações de acesso e integridade

Como administrador da plataforma, quero que o lançamento em lote siga as mesmas validações do lançamento individual, para impedir atribuições entre hospitais ou contatos inválidos.

Componentes e módulos relacionados: `require_role("manager")` em `backend/api/routes/on_call.py`, `OnCallService`, `get_db`, RLS e triggers da migration `065_on_call_roster.sql`.

Critérios de aceite:

* Somente usuário autenticado com papel `manager` consegue executar a operação de lote.
* O `hospital_id` de todas as atribuições é obtido da sessão autenticada, e não do payload do cliente.
* O backend rejeita um contato que não exista ou não pertença ao hospital do gestor autenticado.
* A especialidade persistida é obtida do contato validado, sem aceitar uma especialidade informada pelo cliente.
* As políticas RLS e os triggers de integridade de `on_call_assignments` permanecem aplicáveis aos registros do lote.

## Requisitos funcionais

### Domínio: leitura e seleção de turnos

**RF-01.** A tela `frontend/app/manager/on-call/page.tsx` deve obter os turnos por `shiftsApi.listShifts`, que consome `GET /api/schedule/shifts`. Relacionado a: US-01.

**RF-02.** A interface de lançamento em lote deve disponibilizar somente turnos cujo campo normalizado `isActive` seja verdadeiro e deve respeitar a ordem recebida de `position`. Relacionado a: US-01.

**RF-03.** A interface deve permitir a seleção de um contato existente, de pelo menos um dia e de pelo menos um turno para compor um lote. Relacionado a: US-02.

**RF-04.** A interface deve manter o fluxo existente de lançamento individual com `starts_at` e `ends_at` livres, incluindo o uso para períodos de 24 horas e blocos de fim de semana. Relacionado a: US-02.

### Domínio: prévia e derivação de períodos

**RF-05.** A interface deve exibir, antes da confirmação, a contagem de combinações de dias e turnos selecionados e o limite máximo configurado para uma requisição de lote. Relacionado a: US-03.

**RF-06.** A operação de lote deve gerar atomica e integralmente exatamente uma atribuição por combinação apresentada na prévia, ou nenhuma atribuição quando qualquer validação ou persistência falhar. Relacionado a: US-03, US-05.

**RF-07.** Para uma combinação cujo horário final seja posterior ao horário inicial, a operação deve derivar `starts_at` e `ends_at` na mesma data selecionada, usando respectivamente `start_time` e `end_time` de `hospital_shifts`. Relacionado a: US-04.

**RF-08.** Para uma combinação cujo `end_time` seja anterior ao `start_time`, a operação deve derivar o `ends_at` no dia seguinte ao dia selecionado. Relacionado a: US-04.

**RF-09.** A derivação e a serialização dos períodos do lote devem usar o fuso configurado do hospital, obtido pelo serviço de sobreaviso, com `America/Sao_Paulo` somente como fallback. Relacionado a: US-04.

**RF-10.** A operação deve rejeitar qualquer período derivado que não satisfaça `ends_at > starts_at`, em alinhamento ao modelo `OnCallAssignmentCreate` e à restrição `on_call_assignments_period_valid`. Relacionado a: US-04.

### Domínio: criação de atribuições

**RF-11.** O cliente `onCallApi` deve expor uma operação específica para enviar o lançamento em lote ao domínio `/api/on-call`, contendo exclusivamente `contact_id`, datas no formato `YYYY-MM-DD` e IDs de turno. Relacionado a: US-05.

**RF-12.** A rota de lote no domínio `backend/api/routes/on_call.py` deve delegar a criação ao serviço de sobreaviso, mantendo a separação atual entre rota e regra de negócio, e deve sempre fornecer ao serviço o cliente RLS da sessão autenticada. Relacionado a: US-05.

**RF-13.** O serviço deve persistir cada período derivado em `on_call_assignments`, sem criar ou modificar registros em `schedule_slots`, `shift_swap` ou dados de faturamento. Relacionado a: US-05.

**RF-14.** O serviço deve obter a `specialty_id` a partir do contato validado, tal como ocorre em `OnCallService.create_assignment`. Relacionado a: US-05, US-06.

**RF-15.** A criação em lote não deve introduzir regra que bloqueie períodos sobrepostos. Relacionado a: US-05.

**RF-16.** Ao término bem-sucedido da operação, a tela deve recarregar especialidades, contatos e a janela de sobreaviso exibida por meio do método `load` já existente. Relacionado a: US-05.

### Domínio: autorização, isolamento e integridade

**RF-17.** A rota de lote deve exigir `require_role("manager")`, seguindo a criação individual de atribuição. Relacionado a: US-06.

**RF-18.** A rota e o serviço devem obter o `hospital_id` e o identificador do ator a partir de `get_current_user`, sem aceitar `hospital_id` nem `specialty_id` no payload do cliente. Relacionado a: US-06.

**RF-19.** Antes de persistir o lote, o serviço deve validar o contato no escopo do `hospital_id` autenticado com a mesma semântica de `get_contact_or_404`. Relacionado a: US-06.

**RF-20.** Os registros do lote devem continuar sujeitos às políticas RLS de `on_call_assignments` e ao trigger `validate_on_call_assignment_tenant`. Relacionado a: US-06.

**RF-21.** Antes de derivar ou persistir os períodos, o backend deve calcular a quantidade solicitada e rejeitar qualquer lote acima de um limite máximo configurado. A resposta de rejeição deve informar a quantidade solicitada e o máximo permitido; nenhuma atribuição do lote pode ser criada. O valor exato do limite será definido na SPEC. Relacionado a: US-03, US-05.

## Requisitos não funcionais

### Performance

**RNF-01.** A prévia de contagem deve ser calculada no cliente a partir das seleções já carregadas, sem consultas adicionais para cada combinação de dia e turno.

**RNF-02.** A leitura dos turnos deve reutilizar o endpoint autenticado `GET /api/schedule/shifts`, cujo serviço limita a resposta a no máximo 24 turnos por hospital.

### Segurança

**RNF-03.** A operação em lote deve preservar autenticação por sessão, autorização de gestor, filtragem por `hospital_id` e RLS já usados no domínio de sobreaviso.

**RNF-04.** O payload e os logs da nova operação não devem expor telefone, CRM, token de sessão ou segredo. Logs devem seguir o padrão já aplicado às rotas de sobreaviso, sem registrar dados sensíveis do contato.

**RNF-05.** A persistência do lote deve usar obrigatoriamente o cliente RLS `self.db` recebido de `get_db`, nunca `self.admin_db` nem service role. A dependência interna preexistente `admin_db` permanece permitida para fluxos que já a utilizam, desde que não participe da persistência do lote.

### Usabilidade

**RNF-06.** A tela deve mostrar os horários de início e fim de cada turno selecionável, permitindo identificar visualmente os turnos que cruzam a meia-noite.

**RNF-07.** Enquanto a operação de lote estiver em envio, os controles de confirmação devem seguir o estado `submitting` já usado na tela para evitar múltiplos envios simultâneos.

**RNF-08.** Erros de validação retornados pelo backend devem ser apresentados pelo mecanismo de erro já usado em `frontend/app/manager/on-call/page.tsx`, sem limpar silenciosamente as seleções do gestor.

### Confiabilidade e regressão

**RNF-09.** Devem existir testes automatizados para: derivação de turno no mesmo dia, derivação de turno que cruza meia-noite com `ends_at` no dia seguinte e `ends_at > starts_at`, contagem de combinações e criação atômica da quantidade esperada de atribuições.

**RNF-10.** Devem existir testes automatizados que comprovem a rejeição da operação para usuário sem papel de gestor e para contato de outro hospital.

**RNF-11.** A cobertura de regressão deve confirmar que sobreposições continuam permitidas e que o lançamento individual de período livre permanece funcional.

**RNF-12.** A implementação não deve alterar o contrato ou a experiência de consumo da escala médica em `frontend/app/on-call/page.tsx`.

**RNF-13.** Deve existir teste automatizado que comprove que a criação em lote recebeu o cliente RLS da sessão e não persiste por `self.admin_db` ou service role.

**RNF-14.** Deve existir teste automatizado que comprove a rejeição, antes da persistência, de um lote acima do limite máximo configurado e que valide a presença da quantidade solicitada e do máximo permitido na mensagem de erro.
