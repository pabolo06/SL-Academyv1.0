# User stories e requisitos: importação de planilha de sobreaviso

## Contexto e aderência ao código existente

Esta feature adiciona a importação de planilha como terceiro caminho de lançamento na tela do gestor de sobreaviso. Os lançamentos existentes por turno e por período livre permanecem disponíveis e inalterados.

Integrações identificadas no repositório:

- `frontend/app/manager/on-call/page.tsx` já concentra o cadastro e os dois modos atuais de lançamento. A interface de importação deve ser incluída nessa tela, preservando o carregamento de especialidades, contatos, escala e fuso horário já realizado por `load`.
- `frontend/lib/api/on_call.ts` centraliza o cliente do domínio e deve receber os métodos do fluxo de modelo, prévia e confirmação. `fetchApi` em `frontend/lib/api/client.ts` já envia `FormData` sem forçar `Content-Type` e aplica o token CSRF a mutações.
- `frontend/app/api/[...proxy]/route.ts` encaminha o corpo bruto e os cabeçalhos das requisições ao FastAPI, portanto suporta o reenvio do arquivo via `multipart/form-data` sem uma rota Next.js adicional.
- `backend/api/routes/on_call.py` já protege escritas com `require_role("manager")`, `get_current_user`, cliente autenticado por `get_db` e, no lote por turno, valida a origem e o CSRF. Os novos endpoints pertencem ao mesmo router `/api/on-call` e devem adotar esses controles.
- `backend/services/on_call_service.py` já obtém o fuso do hospital, consulta contatos e turnos ativos por `hospital_id`, deriva o fim de turno no dia seguinte e executa um único `insert(rows)` no cliente RLS. O serviço deve ser estendido para a resolução, validação e materialização da importação.
- `backend/models/on_call.py` contém os contratos Pydantic v2 e `normalize_phone`, que deve ser reutilizado para desempatar contatos. Os contratos específicos de prévia e confirmação devem seguir o mesmo padrão, com `model_validate` e `model_dump` quando aplicável.
- `backend/utils/file_validation.py` já limita planilhas a 10 MB e aceita CSV e XLSX. `backend/api/routes/upload.py` contém o precedente de leitura com `pandas`, `BytesIO`, `read_csv` e `read_excel`, mas sua rota e seu retorno genérico não devem ser reutilizados como decisão de validação do domínio.
- `backend/services/on_call_bulk_idempotency_service.py` e `supabase/migrations/069_on_call_bulk_idempotency.sql` implementam persistência de idempotência por hospital e gestor, gravando somente HMAC da chave. A importação deve estender ou reutilizar esse mecanismo, sem persistir o hash bruto do arquivo nem o contexto canônico em claro.
- `supabase/migrations/065_on_call_roster.sql` estabelece as tabelas `on_call_specialties`, `on_call_contacts` e `on_call_assignments`, o trigger `validate_on_call_assignment_tenant` e as políticas RLS. Novas migrações, se necessárias, devem ficar em `supabase/migrations` e ser aplicadas pela CLI do Supabase.
- Os testes existentes do domínio estão em `backend/tests/test_on_call_service.py`, `backend/tests/test_on_call_bulk_idempotency.py`, `backend/tests/test_shift_and_on_call_contracts.py`, `frontend/__tests__/app/manager/on-call.test.tsx` e `frontend/__tests__/lib/on-call-bulk-api.test.ts`.

`frontend/components/SpreadsheetUpload.tsx` não deve ser empregado como parser desta feature. Ele interpreta arquivos com `Papa.parse` no navegador e não processa corretamente o contêiner XLSX. O parse da importação ocorre exclusivamente no backend.

## Escopo excluído

- Tela médica de sobreaviso.
- Escala operacional, `schedules`, `schedule_slots`, `shift_swap` e faturamento.
- Criação implícita ou assistida de especialidades e contatos a partir da planilha.
- Correção do comportamento de XLSX de `SpreadsheetUpload` para outros usos.
- Deduplicação automática de arquivos de conteúdo diferente e importação parcial.

## User stories

### Modelo e envio de arquivo

#### US-01 - Obter modelo de importação

Como gestor, quero baixar um modelo de planilha de sobreaviso, para preencher os dados no contrato aceito pela importação.

Referências de integração: `frontend/app/manager/on-call/page.tsx`, `frontend/lib/api/on_call.ts` e o novo endpoint no router `backend/api/routes/on_call.py`.

Critérios de aceite:

1. A tela do gestor disponibiliza uma ação para baixar um arquivo XLSX.
2. O arquivo contém exatamente uma aba.
3. A aba contém as colunas `especialidade`, `contato`, `telefone`, `data`, `turno`, `inicio`, `fim` e `observacoes`.
4. O modelo contém uma linha de exemplo preenchida.
5. As colunas obrigatórias indicadas no modelo são `especialidade`, `contato` e `data`; `telefone`, `turno`, `inicio`, `fim` e `observacoes` são identificadas como opcionais, respeitando a regra de preenchimento do período.

#### US-02 - Enviar arquivo para conferência

Como gestor, quero enviar uma planilha CSV ou XLSX para conferência, para identificar problemas antes de gravar sobreavisos.

Referências de integração: `frontend/app/manager/on-call/page.tsx`, `frontend/lib/api/on_call.ts`, `backend/api/routes/on_call.py`, `backend/utils/file_validation.py` e `backend/api/routes/upload.py` como precedente de parse no servidor.

Critérios de aceite:

1. O envio transmite o arquivo original em `multipart/form-data` a um endpoint próprio de sobreaviso.
2. A interface não interpreta CSV ou XLSX no navegador para decidir a validade das linhas.
3. A API aceita somente CSV e XLSX de até 10 MB.
4. A API rejeita arquivo com mais de 5.000 linhas antes de oferecer confirmação.
5. O envio e a prévia não inserem, atualizam ou removem registros de `on_call_assignments`, `on_call_contacts` ou `on_call_specialties`.
6. A interface mantém em memória os bytes do arquivo que produziram a prévia.
7. A API aceita CSV com MIME `application/vnd.ms-excel` quando a extensão e o conteúdo forem CSV, mas rejeita `.xls` com a mensagem acionável `formato .xls antigo não é aceito; salve como .xlsx ou CSV`.

#### US-03 - Escolher aba de arquivo XLSX

Como gestor, quero escolher a aba de um XLSX que contenha mais de uma aba, para conferir os dados da aba correta antes da importação.

Referências de integração: novo fluxo de prévia em `backend/api/routes/on_call.py` e `backend/services/on_call_service.py`, acionado pela tela `frontend/app/manager/on-call/page.tsx`.

Critérios de aceite:

1. Para XLSX com uma única aba, a API a lê sem solicitar escolha.
2. Para XLSX com mais de uma aba, a API retorna a lista de abas disponíveis sem gerar prévia até que o gestor escolha uma delas.
3. A API não seleciona automaticamente a primeira aba nem uma aba por semelhança de nome.
4. A prévia informa a aba efetivamente lida.

### Leitura e validação da planilha

#### US-04 - Conferir interpretação do arquivo CSV

Como gestor, quero saber a codificação e o separador usados na leitura do CSV, para corrigir o arquivo quando a interpretação não corresponder ao seu conteúdo.

Referências de integração: parse específico no backend, sem uso de `SpreadsheetUpload`.

Critérios de aceite:

1. A leitura tenta UTF-8, incluindo UTF-8 com BOM, antes de tentar cp1252 ou latin-1.
2. cp1252 ou latin-1 só são usados quando a decodificação UTF-8 falhar.
3. A leitura detecta vírgula ou ponto e vírgula pelo conteúdo do CSV.
4. A resposta de prévia informa a codificação e o separador efetivamente usados.

#### US-05 - Receber prévia validada por linha

Como gestor, quero revisar os resultados e erros de cada linha antes da confirmação, para não gravar uma escala incompleta ou interpretada de forma incorreta.

Referências de integração: contratos Pydantic em `backend/models/on_call.py`, regras em `backend/services/on_call_service.py` e apresentação em `frontend/app/manager/on-call/page.tsx`.

Critérios de aceite:

1. A prévia informa o total de linhas, o total de linhas válidas e o total de linhas com erro.
2. Cada erro informa o número original da linha do arquivo e um motivo em português simples.
3. Para cada linha válida, a prévia mostra a data interpretada nos formatos curto e extenso com dia da semana, no padrão `03/04/2026 - sexta-feira, 3 de abril de 2026`.
4. Havendo erro, a prévia agrupa as falhas por tipo, mostra em cada grupo os números das linhas e os valores recebidos e declara que nada foi gravado.
5. Havendo ao menos um erro, a ação de confirmação fica bloqueada.

#### US-06 - Resolver especialidade e contato cadastrados

Como gestor, quero que a importação associe cada linha apenas a especialidades e contatos ativos já cadastrados no hospital, para preservar o isolamento do hospital e impedir a criação acidental de dados de terceiros.

Referências de integração: `OnCallService.list_specialties`, `OnCallService.list_contacts`, `normalize_phone` em `backend/models/on_call.py` e tabelas protegidas por RLS em `supabase/migrations/065_on_call_roster.sql`.

Critérios de aceite:

1. A especialidade é comparada sem diferenciar maiúsculas, acentos e espaços nas pontas e deve resolver exatamente uma especialidade ativa, não removida, do hospital da sessão.
2. O contato é comparado pela mesma normalização e deve pertencer à especialidade já resolvida, estar ativo e não removido.
3. Se especialidade ou contato não existir no contexto exigido, a linha falha e o item ausente aparece no agrupamento consolidado, sem repetição.
4. Para contato não cadastrado na especialidade, a linha informa `contato não cadastrado nesta especialidade`.
5. Quando nome e especialidade retornarem mais de um contato, `telefone` se torna obrigatório para a linha.
6. O telefone de desempate é normalizado por `normalize_phone` e deve reduzir o resultado a exatamente um contato.
7. Se a ambiguidade persistir após o telefone, a linha falha; a importação não seleciona o primeiro contato encontrado.
8. A importação não cria nem altera especialidades ou contatos.

#### US-07 - Validar datas, horários e período de sobreaviso

Como gestor, quero que a importação converta datas, horários e turnos no fuso do hospital, para que o período gravado represente a cobertura informada na planilha.

Referências de integração: `OnCallService.get_timezone`, `DEFAULT_HOSPITAL_TIMEZONE`, `_as_time` e a derivação de fim de turno existente em `create_assignments_bulk`.

Critérios de aceite:

1. Datas textuais aceitam somente `DD/MM/AAAA` ou `AAAA-MM-DD`; `DD/MM/AAAA` é interpretada com dia antes do mês.
2. Datas nativas de células Excel são tratadas como valores de data, sem reinterpretação textual.
3. Horários textuais aceitam somente `HH:MM`.
4. Horários nativos de células Excel são tratados como valores de hora, sem reinterpretação textual.
5. Cada linha preenche exclusivamente `turno` ou o par completo `inicio` e `fim`.
6. Preencher `turno` junto de `inicio` ou `fim` gera erro de ambiguidade de período.
7. Não preencher turno nem o par completo de horários gera erro de ausência de período.
8. `turno` resolve por `label` ou `key` entre os `hospital_shifts` ativos do hospital da sessão.
9. O período é montado no fuso horário configurado do hospital, com `America/Sao_Paulo` como fallback.
10. Quando o horário final do turno for menor ou igual ao inicial, o fim é atribuído ao dia seguinte.
11. Sobreposições válidas permanecem permitidas.

### Confirmação, consistência e recuperação

#### US-08 - Confirmar integralmente uma prévia sem erros

Como gestor, quero confirmar uma prévia válida reenviando o mesmo arquivo, para gravar todas as atribuições conferidas em uma operação única.

Referências de integração: inserção única de `OnCallService.create_assignments_bulk`, cliente RLS de `get_db` e trigger `validate_on_call_assignment_tenant`.

Critérios de aceite:

1. A confirmação reenvia em `multipart/form-data` o arquivo original e o comprovante de prévia; ela não envia linhas normalizadas ou IDs de atribuição fornecidos pelo cliente.
2. O backend recalcula o hash dos bytes, faz parse e revalida todas as linhas antes da gravação.
3. O backend grava as atribuições com um único `insert(rows)` usando somente o cliente autenticado por `get_db`.
4. Se qualquer linha não puder ser revalidada ou a inserção falhar, nenhuma atribuição do arquivo é gravada.
5. Em sucesso, todas as linhas válidas do arquivo são gravadas e a resposta informa a quantidade criada.
6. A confirmação não chama repetidamente `POST /api/on-call/assignments/bulk`, pois seu contrato atual suporta um único `contact_id` por requisição.
7. Para importar apenas parte do conteúdo, o gestor precisa remover deliberadamente as linhas indesejadas e gerar uma nova prévia de um novo arquivo.

#### US-09 - Detectar alteração entre prévia e confirmação

Como gestor, quero que a confirmação rejeite uma prévia desatualizada ou adulterada, para não gravar um resultado diferente do que conferi.

Referências de integração: `backend/services/on_call_bulk_idempotency_service.py`, `backend/core/config.py` e novos contratos do router de sobreaviso.

Critérios de aceite:

1. A prévia devolve um comprovante assinado pelo servidor.
2. O comprovante cobre o contexto canônico de importação, composto pelo SHA-256 dos bytes, aba selecionada ou ausência de aba, codificação e separador CSV detectados ou ausentes, e nonce de tentativa, além da contagem de linhas, hospital, gestor, instante de emissão e representação canônica do resultado normalizado.
3. A derivação da chave de idempotência usa esse mesmo contexto canônico de importação; qualquer novo parâmetro que altere a interpretação do arquivo deve entrar tanto no comprovante quanto na chave.
4. O comprovante não contém linhas de atribuição e não concede confiança aos dados enviados pelo cliente.
5. Na confirmação, comprovante ausente ou inválido impede gravação e informa que o arquivo mudou desde a conferência.
6. Quando o comprovante for válido, mas o reparse, os dados cadastrados ou a interpretação não coincidirem com a prévia, a confirmação falha sem gravação e informa a divergência.
7. O comprovante expira em 30 minutos por padrão, com valor configurável por ambiente.

#### US-10 - Refazer conferência após expiração

Como gestor, quero refazer a conferência de um arquivo cujo comprovante expirou, para continuar o lançamento sem localizar e selecionar o arquivo novamente.

Referências de integração: estado em memória de `frontend/app/manager/on-call/page.tsx` e cliente de `frontend/lib/api/on_call.ts`.

Critérios de aceite:

1. Quando a API indicar que o comprovante expirou, a tela apresenta a ação `Refazer conferência`.
2. A ação reenvia os mesmos bytes mantidos em memória e não solicita nova seleção de arquivo.
3. A nova prévia emite um novo comprovante e substitui os dados da prévia anterior na tela.
4. A confirmação permanece bloqueada enquanto a nova prévia não terminar sem erros.

#### US-11 - Reenviar arquivo sem duplicar atribuições e recuperar resultado ambíguo

Como gestor, quero reenviar o mesmo arquivo confirmado sem duplicar seus sobreavisos e, após um resultado ambíguo, poder iniciar conscientemente uma nova tentativa, para não ficar bloqueado sem saber se a escala entrou.

Referências de integração: `OnCallBulkIdempotencyService`, migration `069_on_call_bulk_idempotency.sql` e padrão de HMAC com `settings.session_secret_key`.

Critérios de aceite:

1. A chave de idempotência é calculada no backend a partir do contexto canônico da importação, composto pelo SHA-256 dos bytes, aba selecionada ou ausência de aba, codificação e separador CSV detectados ou ausentes, e nonce de tentativa; ela é escopada por hospital e gestor.
2. O nonce da tentativa normal é vazio ou fixo. Portanto, o reenvio acidental do mesmo arquivo, com a mesma interpretação e o nonce normal, retorna o resultado original e não insere novas atribuições.
3. Somente o HMAC da chave é persistido no mecanismo de idempotência.
4. Em resultado de escrita ambíguo, a reserva de idempotência é preservada e a API devolve 409 com estado de verificação, informando que a importação pode já ter entrado e que o gestor deve conferir a escala antes de decidir.
5. Após essa conferência, a interface oferece exclusivamente a ação explícita `Conferi a escala, importar mesmo assim`. Essa ação, e somente ela, solicita ao servidor um novo nonce de tentativa, revalida os mesmos bytes mantidos em memória e emite novo comprovante vinculado ao nonce. Ela não é acionada automaticamente nem cria nova tentativa sem decisão explícita do gestor.
6. A confirmação com o novo comprovante deriva nova chave e pode gravar a importação. Arquivos com bytes ou interpretação diferentes também não são bloqueados por essa regra e podem manter sobreposições permitidas.

## Requisitos funcionais

### Modelo e interface de importação

#### RF-01

O sistema deve disponibilizar na tela `frontend/app/manager/on-call/page.tsx` um terceiro fluxo de lançamento, denominado importação de planilha, sem remover ou alterar o lançamento por turno e por período livre. Relacionado a US-01 e US-02.

#### RF-02

O sistema deve fornecer modelo XLSX com uma única aba, colunas `especialidade`, `contato`, `telefone`, `data`, `turno`, `inicio`, `fim` e `observacoes`, e uma linha de exemplo preenchida. Relacionado a US-01.

#### RF-03

O cliente de `frontend/lib/api/on_call.ts` deve enviar o arquivo bruto para endpoints próprios de `/api/on-call` em `multipart/form-data`, usando `fetchApi` para preservar cookies, CSRF e encaminhamento pelo proxy existente. Relacionado a US-02, US-08 e US-10.

#### RF-04

O fluxo não deve usar `frontend/components/SpreadsheetUpload.tsx` para parse, validação de conteúdo, seleção de aba ou decisão de confirmação. Relacionado a US-02 e US-03.

#### RF-05

O cliente deve manter em memória o arquivo que originou a prévia até a confirmação bem-sucedida, substituição explícita do arquivo ou encerramento da página. Relacionado a US-02 e US-10.

### Parse e prévia no backend

#### RF-06

O router `backend/api/routes/on_call.py` deve expor endpoints protegidos para obter o modelo, solicitar prévia e confirmar importação, todos restritos ao papel `manager`. Relacionado a US-01, US-02 e US-08.

#### RF-07

O endpoint de prévia deve aceitar somente `.csv` e `.xlsx`, reutilizar a validação de tamanho máximo de 10 MB de `FileValidator`, validar extensão e assinatura ou conteúdo real do formato e rejeitar mais de 5.000 linhas. MIME isolado não pode decidir a aceitação: CSV com MIME `application/vnd.ms-excel` é aceito quando extensão e conteúdo forem CSV; `.xls` é rejeitado antes do parse com mensagem acionável em português. Relacionado a US-02.

#### RF-08

O parser CSV deve detectar vírgula ou ponto e vírgula, tentar UTF-8 e UTF-8 com BOM antes de cp1252 ou latin-1 e retornar a codificação e o separador usados. Relacionado a US-04.

#### RF-09

O parser XLSX deve ler automaticamente arquivo com uma aba e, em arquivo com múltiplas abas, retornar os nomes disponíveis e exigir seleção explícita antes de gerar a prévia. Relacionado a US-03.

#### RF-10

O endpoint de prévia deve retornar total de linhas, totais de linhas válidas e inválidas, linhas válidas normalizadas para exibição, erros por linha, agrupamentos de erros, especialidades faltantes, contatos faltantes e metadados de interpretação do arquivo. Relacionado a US-05 e US-06.

#### RF-11

O sistema deve bloquear a confirmação no cliente e rejeitá-la no servidor quando a prévia contiver pelo menos um erro. Relacionado a US-05 e US-08.

### Regras de resolução e de período

#### RF-12

O serviço de importação, como extensão de `backend/services/on_call_service.py`, deve resolver especialidade e contato exclusivamente entre registros ativos, não removidos e pertencentes ao `hospital_id` da sessão. Relacionado a US-06.

#### RF-13

O sistema deve normalizar nomes para comparação removendo diacríticos, ignorando maiúsculas e preservando o conteúdo interno; espaços somente nas pontas são ignorados. Essa normalização não deve reutilizar `slugify_shift_key` para nomes. Relacionado a US-06.

#### RF-14

Quando o nome de contato for ambíguo dentro da especialidade resolvida, o serviço deve exigir `telefone`, normalizá-lo com `normalize_phone` e aceitar a linha somente se houver um contato resultante. Relacionado a US-06.

#### RF-15

O serviço deve interpretar apenas os formatos de data e horário contratados, preservar valores nativos de data e hora lidos do XLSX e retornar erros por linha para valores inválidos. Relacionado a US-07.

#### RF-16

O serviço deve exigir exatamente um modo de período por linha: turno por `label` ou `key` ativo do hospital, ou o par completo de início e fim. Relacionado a US-07.

#### RF-17

O serviço deve derivar o período no fuso do hospital retornado por `OnCallService.get_timezone`, com fallback `America/Sao_Paulo`, e mover o fim do turno para o dia seguinte quando necessário. Relacionado a US-07.

#### RF-18

O campo `observacoes`, quando preenchido, deve ser persistido em `on_call_assignments.notes`; ausente ou vazio deve seguir a normalização de campo opcional já adotada em `backend/models/on_call.py`. Relacionado a US-07 e US-08.

### Confirmação e idempotência

#### RF-19

A confirmação deve receber somente arquivo original e comprovante de prévia, obter o nonce exclusivamente do comprovante assinado, recalcular hash, reexecutar parse e validações completas e rejeitar qualquer divergência sem gravar atribuições. Relacionado a US-08, US-09 e US-11.

#### RF-20

O comprovante deve ser assinado por HMAC com chave exclusiva do servidor configurada por ambiente, sem valor hardcoded, e cobrir o contexto canônico de importação, resultado normalizado, hospital, gestor e emissão. O contexto canônico inclui bytes, aba, codificação, separador e nonce de tentativa, e é o mesmo empregado para derivar a chave de idempotência. Relacionado a US-09 e US-11.

#### RF-21

O comprovante deve expirar em 30 minutos por padrão, com TTL configurável, e a interface deve oferecer exclusivamente a ação `Refazer conferência` para comprovante expirado. Relacionado a US-09 e US-10.

#### RF-22

A confirmação deve construir todas as linhas servidor-side e usar um único `insert(rows)` em `on_call_assignments` com o cliente RLS autenticado, incluindo `hospital_id`, `specialty_id` derivada do contato, `contact_id`, período, `notes` e `created_by`. Relacionado a US-08.

#### RF-23

O sistema deve tratar o arquivo como unidade indivisível: se a revalidação ou a inserção de qualquer linha falhar, o resultado deve ser zero atribuições persistidas para aquele arquivo. Relacionado a US-08.

#### RF-24

A confirmação deve reutilizar ou estender o mecanismo de `OnCallBulkIdempotencyService` para persistir somente HMAC de chave derivada do contexto canônico de importação, escopada por hospital e gestor. O reenvio com bytes, interpretação e nonce normais idênticos devolve o resultado original. Diante de 409 por resultado ambíguo, a nova tentativa só ocorre após a ação explícita da US-11, com nonce novo emitido pelo servidor e comprovante revalidado. Relacionado a US-11.

#### RF-25

O limite de 5.000 linhas só pode ser mantido depois de teste de integração contra banco real, com `validate_on_call_assignment_tenant` ativo, medindo o tempo de parede do `insert(rows)` único. O insert deve concluir em no máximo 50% do timeout efetivo, obtido de configuração declarada e versionada por ambiente. O teste registra o tempo medido e o timeout usado, e o resultado é documentado. Se a medição exceder 50%, o teto deve ser reduzido para o maior volume medido que cumpra esse critério, com número e motivo apresentados ao responsável, sem ajuste silencioso, afrouxamento da margem ou remoção do teste. Relacionado a US-02 e US-08.

### Testes e regressão

#### RF-26

Os testes backend devem cobrir CSV e XLSX, rejeição acionável de `.xls`, aceitação de CSV com MIME `application/vnd.ms-excel`, `03/04/2026` e `04/03/2026` como datas distintas, data e hora nativas do Excel, ambos os modos de período, ambiguidade de período, resolução de especialidade e contato, desempate por telefone, falha por contato ausente, seleção de aba, revalidação, atomicidade, idempotência por contexto canônico e emissão de nonce novo somente no fluxo explícito pós-409. Relacionado a US-03, US-04, US-06, US-07, US-08, US-09 e US-11.

#### RF-27

Os testes frontend devem cobrir envio em `FormData`, apresentação dos totais e erros da prévia, bloqueio de confirmação em erro, confirmação válida, aviso de expiração e ação `Refazer conferência`, estado de verificação após 409 e a ação explícita `Conferi a escala, importar mesmo assim`, seguindo o padrão de Jest existente para `onCallApi` e `ManagerOnCallPage`. Relacionado a US-02, US-05, US-08, US-10 e US-11.

#### RF-28

Os testes de integração devem provar que a escrita usa cliente RLS, que gestor de outro hospital não acessa dados do hospital alvo e que nenhum fluxo da importação altera `schedules`, `schedule_slots`, `shift_swap` ou faturamento. Relacionado a US-06, US-08 e US-11.

## Requisitos não funcionais

### Segurança

#### RNF-01

Todos os endpoints da importação devem exigir sessão autenticada e papel `manager`, validar origem e CSRF para mutações e obter `hospital_id` e `user_id` exclusivamente do usuário autenticado. Métrica verificável: requisições sem sessão recebem 401, usuários não gestores recebem 403 e o corpo do cliente não pode alterar o hospital ou gestor efetivo.

#### RNF-02

As consultas e a inserção devem usar exclusivamente o cliente criado por `get_db` e continuar sujeitas às políticas RLS das tabelas de sobreaviso. O service role não pode ser usado para prévia ou confirmação. Métrica verificável: teste de contrato confirma o cliente RLS injetado em todas as operações do fluxo de confirmação.

#### RNF-03

O hash do arquivo, o contexto canônico, a chave de idempotência e o comprovante devem ser protegidos por HMAC de chave mantida apenas em configuração de servidor. Nenhum valor bruto de chave, segredo, contexto, contato ou telefone pode ser registrado em logs de erro ou auditoria da importação. Métrica verificável: inspeção de persistência confirma ausência de hash bruto ou contexto canônico da chave de idempotência.

#### RNF-04

O comprovante de prévia deve ser vinculante para hospital, gestor, bytes, interpretação, nonce de tentativa e resultado normalizado, com TTL padrão de 30 minutos. Métrica verificável: troca de arquivo, aba, separador, codificação, nonce, hospital ou gestor resulta em falha sem inserção.

### Confiabilidade e integridade

#### RNF-05

A importação deve ser atômica por arquivo. Métrica verificável: diante de uma linha inválida, de falha de revalidação ou de falha de inserção, a contagem de novas linhas em `on_call_assignments` para a operação é zero.

#### RNF-06

A confirmação deve ser idempotente por hospital, gestor e contexto canônico de importação. Métrica verificável: duas confirmações com os mesmos bytes, interpretação e nonce normal retornam a mesma quantidade criada e a segunda não aumenta o total de atribuições; após 409 ambíguo, somente a ação explícita que obtém nonce novo pode iniciar nova tentativa.

#### RNF-07

A importação deve respeitar a integridade já definida pelo trigger `validate_on_call_assignment_tenant`, preservando a relação entre hospital, especialidade e contato. Métrica verificável: tentativa de associação cruzada entre hospitais ou especialidades é rejeitada pelo fluxo e pelo banco.

### Desempenho e capacidade

#### RNF-08

O tamanho máximo do arquivo é 10 MB e o teto operacional é de até 5.000 linhas. Métrica verificável: arquivos acima de 10 MB recebem 413, arquivos acima do teto validado são rejeitados antes de inserção, `.xls` recebe orientação para salvar como `.xlsx` ou CSV, e CSV válido com MIME `application/vnd.ms-excel` é aceito.

#### RNF-09

A permanência do teto de 5.000 linhas depende de teste de integração em banco real, com `validate_on_call_assignment_tenant` ativo, medindo o tempo de parede do `insert(rows)` único. Métrica verificável: o insert no teto conclui em até 50% do timeout efetivo proveniente de configuração declarada e versionada por ambiente; o teste e a documentação registram o tempo e timeout usados. Se exceder o limite, a configuração registra o maior teto seguro medido, com o número e o motivo, sem afrouxar a margem ou remover o teste.

#### RNF-10

O fluxo deve executar uma única inserção para todas as atribuições confirmadas, sem chamadas repetidas ao endpoint manual de lote. Métrica verificável: teste com múltiplas especialidades e contatos confirma exatamente uma chamada `insert(rows)` durante a confirmação.

### Usabilidade e compatibilidade

#### RNF-11

Todas as falhas de prévia devem ser apresentadas em português simples, com número original da linha, motivo, agrupamento e indicação explícita de que nada foi gravado. Métrica verificável: testes de interface verificam esses quatro elementos em cenário com erro.

#### RNF-12

A prévia deve informar todos os metadados que alteram a interpretação do arquivo: aba, codificação, separador, totais e datas interpretadas das linhas válidas. Métrica verificável: cada resposta de prévia retorna esses campos quando aplicáveis e a tela os renderiza antes da ação de confirmação.

#### RNF-13

O fluxo de importação não deve modificar os contratos atuais de lançamento manual, tela médica, escala operacional, troca de plantão ou faturamento. Métrica verificável: a suíte existente de testes de sobreaviso, escala, `shift_swap` e faturamento permanece aprovada sem mudanças de comportamento nesses domínios.
