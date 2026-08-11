# User Stories e Requisitos

## Feature

Reenvio de convite pendente para usuários administrativos da SL Academy.

## 1. Contexto da análise do código existente

### 1.1 Fluxo administrativo atual

- `backend/api/routes/admin.py:282-323` lista perfis do mesmo hospital usando `hospital_id` da sessão, carrega o e-mail pelo Supabase Auth e deriva `activation_status` como `active` quando `activated_at` existe e `pending` quando está ausente.
- `backend/api/routes/admin.py:533-775` implementa o convite inicial em `POST /api/admin/users/invite`, usa `auth/v1/admin/generate_link`, cria ou atualiza `profiles` com o cliente administrativo e sanitiza o link para o frontend.
- `backend/api/routes/admin.py:791-869` mostra o padrão existente para mutações administrativas: papel `manager`, validação de pertencimento ao hospital e respostas de conflito quando o registro muda durante a operação.
- `backend/middleware/auth.py` implementa `require_role("manager")` e revalida o perfil autoritativo para sessões por cookie. O backend aceita somente `manager` e `doctor` como papéis válidos.
- `frontend/lib/api/hospital.ts:1-20` concentra o cliente `userApi`, incluindo listagem, convite, edição e remoção de usuários.
- `frontend/types/index.ts:555-572` define `User`, `CreateUserRequest` e o status de ativação usado pela tabela. O tipo frontend também contém `admin`, mas isso não amplia a autorização do backend.
- `frontend/components/Users/UsersTable.tsx:22-27` apresenta `activation_status` como `Ativado` ou `Convite pendente`.
- `frontend/components/Users/UsersTable.tsx:43-155` já possui modal de convite, exibição de `invite_link`, cópia via Clipboard API e fallback por `document.execCommand`.
- `frontend/components/Users/UsersTable.tsx:617-965` carrega a lista, mantém ações por linha e renderiza os modais existentes. A ação de reenvio deve ser incorporada nesse componente e ficar associada ao registro da linha.
- `frontend/app/auth/accept-invite/page.tsx:10-120` aceita links sanitizados com `token` e `type` em query string, verifica o token no Supabase Auth, define a senha e conclui o login pelo backend.

### 1.2 Restrições e lacunas relevantes

- `supabase/migrations/054_profiles_activated_at.sql` adiciona `profiles.activated_at` e documenta que o campo representa o primeiro login com senha após a ativação. Esse é o dado autoritativo para classificar o convite como pendente.
- `supabase/migrations/0021_rls_policies_fixed.sql:57-74` restringe leitura de perfis ao hospital da sessão e permite atualização gerencial no mesmo hospital. A nova mutação deve preservar essa fronteira, ainda que precise do cliente administrativo para chamar o Supabase Auth.
- `backend/utils/rate_limiter.py:15-80` implementa um limitador Redis de janela fixa e, em `rate_limit_by_user_and_hospital`, usa a combinação hospital e gestor. Esse mecanismo não atende sozinho à cota compartilhada por usuário convidado em janela deslizante de 24 horas.
- `frontend/lib/api/client.ts:184-260` usa cookies, CSRF em mutações e `Idempotency-Key` por padrão. O novo cliente deve seguir esse fluxo, sem criar autenticação paralela.
- `frontend/components/Users/UsersTable.tsx:143-145` informa atualmente validade de 24 horas para o link. Esse texto precisa ser alinhado à validade global aprovada de 7 dias.
- Não foi localizado no repositório um controle existente de reenvio por usuário convidado, uma operação específica de revogação de convite ou testes dedicados para essa feature. Esses contratos devem ser adicionados sem alterar o fluxo de aceite existente.

### 1.3 Decisões preservadas da discovery

- O escopo é uma extensão do fluxo administrativo de convites.
- Somente gestores com papel `manager` do mesmo hospital podem solicitar o reenvio.
- O reenvio só aparece para perfil com `activated_at` ausente, exposto pela lista como `activation_status: "pending"`.
- Cada operação gera um novo link pelo Supabase Auth, substitui o token anterior e usa o destino existente `/auth/accept-invite`.
- Cada novo link tem validade global de 7 dias no Supabase.
- O link é exibido para cópia manual. Não há envio automático por e-mail nesta entrega.
- A cota é compartilhada entre gestores do mesmo hospital e é calculada por usuário convidado: no máximo 3 reenvios em qualquer janela deslizante de 24 horas.
- O convite inicial não consome a cota.
- A decisão de cota deve ser atômica sob concorrência. Falha antes de qualquer emissão deve desfazer a reserva; se o Auth já emitir o link e a resposta não puder ser processada, a emissão conta como reenvio e a cota não é revertida.
- Histórico, data do último envio e métricas de reenvio não fazem parte do escopo.

## 2. User Stories

### Domínio A. Identificação e autorização

#### US-01. Identificar convites pendentes

**Como** gestor do hospital, **quero** identificar na tabela de usuários quais perfis ainda estão com convite pendente e ter uma ação de reenvio nessas linhas, **para** gerar um novo acesso sem iniciar outro fluxo de cadastro.

**Critérios de aceite**

1. Dado um usuário retornado por `GET /api/admin/users` com `activation_status: "pending"`, a linha exibe a ação de reenvio.
2. Dado um usuário com `activation_status: "active"`, a linha não exibe a ação de reenvio.
3. A ação não aparece para usuário fora da lista filtrada pelo `hospital_id` do gestor.
4. O status exibido continua sendo derivado de `activated_at`; o frontend não substitui esse dado por estado local permanente.
5. Após uma resposta `409 Conflict` informando que o usuário foi ativado, a tabela atualiza os dados e remove a ação da linha.

**Integração existente:** `UsersTable`, `userApi.getAll`, `list_users` e `profiles.activated_at`.

#### US-02. Autorizar o reenvio no tenant correto

**Como** gestor `manager`, **quero** solicitar reenvio somente para um usuário pendente do meu hospital, **para** evitar emissão de convite para contas ativas ou de outro tenant.

**Critérios de aceite**

1. Uma sessão sem autenticação não consegue executar a operação e recebe `401`.
2. Uma sessão com papel `doctor` não consegue executar a operação e recebe `403`.
3. Uma sessão com papel diferente de `manager`, inclusive o tipo `admin` presente somente em alguns tipos frontend, não recebe autorização no backend.
4. O backend obtém o `hospital_id` do usuário autenticado e não aceita hospital informado pelo corpo ou pela query para ampliar o escopo.
5. Um alvo inexistente, excluído ou pertencente a outro hospital retorna `404` de forma idêntica, não gera link e não modifica cota ou perfil do hospital da sessão.
6. O cliente administrativo do Supabase não é exposto no contrato HTTP, no frontend ou nos logs.

**Integração existente:** `require_role("manager")`, `get_admin_db`, `get_admin_supabase`, `profiles.hospital_id` e políticas RLS.

### Domínio B. Emissão e uso do novo link

#### US-03. Reemitir convite manualmente

**Como** gestor autorizado, **quero** reemitir o convite de um perfil pendente e visualizar o novo link no modal existente, **para** compartilhá-lo por outro canal com a pessoa convidada.

**Critérios de aceite**

1. Ao acionar o reenvio para um perfil pendente, o frontend chama a rota administrativa de reenvio com o identificador do usuário da linha.
2. Para um usuário existente e ainda pendente, o backend gera o link usando `type: "recovery"` na integração atual com `auth/v1/admin/generate_link` e o redirect `/auth/accept-invite`.
3. A resposta contém o novo link já sanitizado para o domínio configurado do frontend, sem URL interna do Supabase.
4. O `UsersTable` reutiliza o modal de convite ou o mesmo contrato visual de exibição e cópia manual já existente.
5. O modal permite copiar o link pela Clipboard API e mantém o fallback de cópia já existente.
6. Nenhum e-mail é disparado automaticamente pela aplicação como parte dessa operação.
7. A resposta de sucesso não inclui histórico, contador histórico ou data do último envio, pois esses dados estão fora do escopo.

**Integração existente:** `admin.py`, `_get_invite_base_url`, `_sanitize_supabase_invite_link`, `userApi`, `fetchApi` e `InviteModal`.

#### US-04. Usar somente o convite mais recente

**Como** usuário convidado, **quero** que o link mais recente seja o único link válido, **para** que o reenvio substitua imediatamente o convite anterior.

**Critérios de aceite**

1. Após um reenvio bem-sucedido, uma tentativa de aceitar o link anterior falha no fluxo de `accept-invite` como link inválido ou expirado.
2. Após o reenvio, o novo link é aceito pelo formato atual de query string com `token` e `type` suportado pela página `/auth/accept-invite`.
3. A substituição ocorre no Supabase Auth durante a emissão do novo link `recovery`; não é criada uma página ou fluxo de autenticação paralelo.
4. Um teste de integração real contra um projeto Supabase controlado comprova que o link anterior é rejeitado e que o novo link é aceito. A feature só pode declarar a invalidação após esse teste passar.

**Integração existente:** `frontend/app/auth/accept-invite/page.tsx`, Supabase Auth e sanitização de links em `admin.py`.

#### US-05. Respeitar validade global de 7 dias

**Como** gestor que compartilha um convite, **quero** que cada novo link tenha validade de 7 dias, **para** que a pessoa convidada tenha um prazo operacional previsível.

**Critérios de aceite**

1. A configuração operacional do projeto Supabase define a validade global dos links de e-mail em 7 dias, e `supabase/config.toml` registra `auth.email.otp_expiry = 604800` como referência/evidência local.
2. A documentação de operação registra que essa configuração também afeta outros links de autenticação por e-mail do projeto.
3. A interface não informa mais validade de 24 horas para o convite reemitido.
4. A aplicação não implementa um segundo mecanismo local de expiração por convite nem altera o TTL da sessão.
5. A página de aceite continua exibindo a mensagem existente para link inválido ou expirado quando o Supabase rejeitar o token.

**Integração existente:** configuração do projeto Supabase, `supabase/config.toml` como referência de configuração local e `accept-invite`.

### Domínio C. Cota compartilhada e consistência

#### US-06. Aplicar cota compartilhada por usuário convidado

**Como** gestor do hospital, **quero** que a cota de reenvios seja compartilhada entre todos os gestores e calculada por usuário convidado, **para** que a restrição não possa ser contornada alternando gestores.

**Critérios de aceite**

1. A chave lógica da cota inclui pelo menos `hospital_id` e o identificador do usuário convidado.
2. O convite inicial em `POST /api/admin/users/invite` não consome uma unidade da cota de reenvio.
3. O primeiro, segundo e terceiro reenvios concluídos na janela de 24 horas são permitidos.
4. O quarto reenvio na mesma janela é rejeitado, independentemente do gestor que o solicitou.
5. Um reenvio para outro usuário convidado não usa a cota do primeiro usuário.
6. Um reenvio em outro hospital não compartilha a cota do hospital atual.

#### US-07. Aplicar janela deslizante de 24 horas

**Como** gestor autorizado, **quero** que a cota considere exatamente as operações concluídas nas últimas 24 horas, **para** que uma operação antiga libere a cota sem depender de virada de janela fixa.

**Critérios de aceite**

1. Ao avaliar uma solicitação, somente reenvios concluídos com timestamp dentro da janela deslizante de 24 horas são contabilizados.
2. Um reenvio que completou 24 horas deixa de bloquear uma nova operação.
3. O cálculo não usa a chave do limitador global por gestor, pois esse limitador é de janela fixa e não é compartilhado por usuário convidado.
4. O resultado do controle de cota informa o tempo restante até a próxima liberação quando a operação é rejeitada.

#### US-08. Proteger a cota contra concorrência e falhas

**Como** gestor, **quero** que o sistema reserve a cota e gere o link de forma consistente, **para** que cliques simultâneos não ultrapassem o limite e falhas antes da emissão não consumam cota.

**Critérios de aceite**

1. Com duas ou mais solicitações simultâneas para o mesmo usuário, a soma de reenvios aceitos na janela não ultrapassa 3.
2. A decisão de aceitar ou rejeitar a cota ocorre atomicamente no backend e não depende de contagem feita pelo frontend.
3. Se a chamada ao Supabase Auth falhar sem emitir um link após a reserva, a reserva é revertida e a tentativa não conta como reenvio concluído.
4. Se o Auth emitir o link, mas a resposta falhar ou não puder ser extraída ou sanitizada, a operação retorna erro operacional, não reverte a reserva e conta como reenvio para a cota.
5. Quando a emissão externa já ocorreu, o backend não faz retry automático que possa gerar outro link; um erro interno não pode criar uma segunda emissão para a mesma operação.
6. O limite continua correto quando gestores diferentes fazem solicitações simultâneas para o mesmo usuário.

### Domínio D. Estados da interface e respostas HTTP

#### US-09. Evitar cliques duplicados

**Como** gestor, **quero** que a ação fique desabilitada enquanto o reenvio está em andamento, **para** não criar solicitações duplicadas por múltiplos cliques.

**Critérios de aceite**

1. Ao iniciar a solicitação, o controle da linha fica desabilitado até receber uma resposta do backend.
2. O estado de carregamento não permite iniciar uma segunda chamada para o mesmo usuário a partir da mesma linha.
3. Em sucesso, o modal mostra o link retornado e o estado de carregamento termina.
4. Em erro, o estado de carregamento termina e uma mensagem baseada na resposta do backend é exibida.
5. Em resposta de limite excedido, a ação permanece visível, mas desabilitada até o momento indicado por `retryAfterSeconds` no `ApiError`, derivado do `Retry-After`.
6. Repetir uma solicitação com a mesma `Idempotency-Key` enquanto ela está em andamento indica que a operação continua em processamento, sem nova emissão ou consumo de cota; depois de concluída, a mesma chave reutiliza a resposta original. Uma chave diferente representa uma nova operação.

**Integração existente:** padrão de `fetchApi`, `ApiError`, estados locais de `UsersTable` e `InviteModal`.

#### US-10. Reagir a ativação concorrente

**Como** gestor, **quero** receber uma resposta distinta quando o usuário foi ativado antes do reenvio, **para** não exibir uma ação de convite que deixou de ser válida.

**Critérios de aceite**

1. Se `activated_at` estiver preenchido quando o backend validar o alvo, a operação retorna `409 Conflict`.
2. A resposta de usuário ativado é distinta da resposta de cota excedida, que usa `429 Too Many Requests`.
3. O frontend interpreta o `409`, recarrega a lista ou atualiza a linha e remove a ação de reenvio.
4. A resposta `409` não consome cota e não gera novo link.

## 3. Requisitos Funcionais

### Domínio A. Seleção e autorização

#### RF-01. Classificação de pendência

O backend deve retornar `activation_status: "pending"` somente quando `profiles.activated_at` estiver ausente e `activation_status: "active"` quando o campo estiver preenchido. Relacionado a US-01 e US-10. Integração: `backend/api/routes/admin.py:list_users` e migration `054_profiles_activated_at.sql`.

#### RF-02. Regra de visibilidade da ação

O frontend deve renderizar a ação de reenvio somente para registros cujo `activation_status` seja `pending`. O status não pode ser inferido apenas da existência de e-mail ou de `created_at`. Relacionado a US-01. Integração: `frontend/components/Users/UsersTable.tsx` e `frontend/types/index.ts`.

#### RF-03. Autorização por papel

A rota de reenvio deve usar `Depends(require_role("manager"))` ou contrato equivalente já aplicado às rotas administrativas. `doctor` e qualquer papel não aceito por `middleware/auth.py` devem receber `403`. Relacionado a US-02.

#### RF-04. Escopo pelo hospital da sessão

A operação deve obter `hospital_id` de `current_user`, localizar o perfil com esse hospital e rejeitar alvo de outro tenant. O corpo da solicitação não deve permitir substituir o hospital autorizado. Relacionado a US-02 e US-06. Integração: `get_admin_db`, RLS de `profiles` e padrão de `update_user` em `admin.py`.

#### RF-05. Validação de perfil ativo no backend

Antes de reservar a cota ou emitir o link, o backend deve verificar que o perfil existe, pertence ao hospital da sessão, não está excluído e possui `activated_at` nulo. Alvo inexistente, excluído ou cross-tenant deve retornar `404`, sem reservar cota nem chamar o Supabase Auth. Relacionado a US-01, US-02 e US-10.

#### RF-06. Conflito por ativação concorrente

Se a validação encontrar `activated_at` preenchido, a rota deve retornar HTTP `409 Conflict`, sem emissão de link e sem consumo de cota. Relacionado a US-10.

### Domínio B. Emissão e token

#### RF-07. Emissão pelo Supabase Auth

O backend deve reutilizar `get_admin_supabase`, `settings.supabase_url` e o endpoint `auth/v1/admin/generate_link` para gerar o novo convite. Para usuário existente e pendente, deve usar `type: "recovery"`, preservando o redirect configurado para `/auth/accept-invite`. Relacionado a US-03 e US-04. Integração: `invite_user` e helpers de convite em `admin.py`.

#### RF-08. Sanitização da resposta

O link retornado ao frontend deve ser reconstruído por `_sanitize_supabase_invite_link`, contendo somente o domínio frontend configurado, `/auth/accept-invite`, `token` e `type`. URLs internas do Supabase não podem ser retornadas. Relacionado a US-03.

#### RF-09. Substituição do token anterior

Cada reenvio aceito deve usar `recovery` para usuário existente e pendente e substituir o token anterior por meio da emissão nativa do Supabase Auth. O contrato de aceite deve continuar reconhecendo somente o link mais recente. Relacionado a US-04. A comprovação deve ser feita por teste de integração real contra um projeto Supabase controlado, tentando aceitar o link anterior e o novo.

#### RF-10. Validade operacional de sete dias

O ambiente Supabase usado pela aplicação deve ser configurado para validade global de links de e-mail de 7 dias, com `auth.email.otp_expiry = 604800` em `supabase/config.toml` como referência/evidência local. Essa configuração não deve alterar o TTL da sessão. Deve haver evidência de aplicação e verificação no projeto Supabase remoto, pois não há parâmetro individual de expiração exposto pelo contrato atual de `generate_link`. Relacionado a US-05.

#### RF-11. Ausência de envio automático

O backend deve retornar o link para cópia manual e não deve adicionar chamada de SMTP, tarefa Celery ou outro canal automático para enviar o convite. Relacionado a US-03 e US-05.

#### RF-12. Contrato de sucesso

Em sucesso, a rota deve retornar o identificador do usuário, o e-mail aplicável, o status da operação e o `invite_link` sanitizado. O contrato deve permitir que o frontend reutilize a exibição existente no modal. Relacionado a US-03.

### Domínio C. Cota

#### RF-13. Chave compartilhada da cota

O mecanismo de cota deve agrupar operações por `(hospital_id, invited_user_id)`, independentemente do `user_id` do gestor que iniciou a chamada. Relacionado a US-06.

#### RF-14. Exclusão do convite inicial

A chamada existente de convite inicial não deve registrar uma operação de reenvio nem reduzir o limite de 3 reenvios. Relacionado a US-06. Integração: preservar o contrato de `POST /api/admin/users/invite`.

#### RF-15. Limite de três reenvios

O backend deve aceitar no máximo 3 reenvios concluídos para o mesmo usuário convidado e hospital dentro de uma janela deslizante de 24 horas. Relacionado a US-06 e US-07.

#### RF-16. Janela deslizante

O cálculo deve considerar timestamps de reenvios concluídos no intervalo de 24 horas anterior à solicitação. A implementação não deve tratar a janela como um bucket fixo iniciado na primeira chamada. Relacionado a US-07.

#### RF-17. Reserva atômica sob concorrência

A reserva da cota deve ser feita em operação transacional ou mecanismo equivalente com lock, constraint ou RPC atômica. Duas solicitações simultâneas não podem observar a mesma unidade livre e ambas ultrapassar o limite. Relacionado a US-08. Integração: migration/RPC em `supabase/migrations`, seguindo o padrão transacional usado em migrations de domínio existentes.

#### RF-18. Reversão da reserva

Quando a chamada ao Auth falhar sem emitir um link, a operação reservada deve ser revertida na mesma unidade lógica e não pode ser contada como reenvio concluído. Se o Auth já tiver emitido o link, mas a resposta falhar ou não puder ser extraída ou sanitizada, a reserva não deve ser revertida, a operação deve retornar erro operacional e deve contar como reenvio. Relacionado a US-08.

#### RF-19. Resposta de limite excedido

Quando não houver unidade disponível, a rota deve retornar HTTP `429 Too Many Requests` e o cabeçalho `Retry-After` com o tempo restante até a próxima liberação aplicável. O cliente deve expor esse valor em segundos como `retryAfterSeconds` no contrato de `ApiError`. Relacionado a US-06, US-07 e US-09.

#### RF-20. Separação de conflitos

O backend deve manter códigos observáveis distintos para perfil já ativado (`409`), cota excedida (`429`) e falha interna/dependência. O frontend não deve apresentar todos esses estados como uma única mensagem genérica. Relacionado a US-08 e US-10.

### Domínio D. Frontend

#### RF-21. Ação por linha

`UsersTable` deve incluir a ação associada ao `user.id` da linha e não a um índice de paginação ou e-mail. A ação deve respeitar busca, filtros, paginação e recarregamento já implementados. Relacionado a US-01 e US-03.

#### RF-22. Cliente de API

`frontend/lib/api/hospital.ts` deve expor um método específico para reenvio, usando `fetchApi` e o padrão de cookies, CSRF e `Idempotency-Key` já existente. O contrato deve preservar a mesma `Idempotency-Key` em retries da mesma operação: uma chave em andamento indica processamento sem nova emissão ou consumo de cota, e uma chave concluída reutiliza a resposta original sem nova emissão ou consumo de cota. Relacionado a US-03 e US-09.

#### RF-23. Bloqueio durante a chamada

O estado de carregamento deve ser controlado por usuário ou por ação ativa, desabilitando a ação até a resposta. Uma segunda chamada para o mesmo usuário não deve ser iniciada pelo mesmo componente enquanto a primeira estiver pendente. Relacionado a US-09.

#### RF-24. Reuso do modal de convite

O modal deve mostrar o link retornado, o e-mail do perfil e o controle de cópia já existente, sem criar uma segunda página de compartilhamento. Relacionado a US-03.

#### RF-25. Estado de cota esgotada

Após `429`, a ação deve permanecer visível e desabilitada, usando `retryAfterSeconds` no `ApiError`, derivado de `Retry-After`, para programar a próxima reabilitação. O frontend não deve presumir que a cota foi liberada somente porque a página permaneceu aberta. Relacionado a US-07 e US-09.

#### RF-26. Estado de ativação concorrente

Após `409`, o frontend deve atualizar a lista ou o registro afetado, remover a ação de reenvio e informar que o convite não é mais aplicável. Relacionado a US-10.

#### RF-27. Texto de validade

Todo texto do fluxo de convite deve informar 7 dias quando mencionar validade. O texto existente que informa 24 horas deve ser removido ou atualizado. Relacionado a US-05. Integração: `UsersTable.tsx`.

### Domínio E. Operação e testes

#### RF-28. Configuração Supabase registrada

A entrega deve registrar a configuração operacional de validade global de 7 dias e seu impacto sobre outros links de autenticação por e-mail. `supabase/config.toml` deve conter `auth.email.otp_expiry = 604800` como referência/evidência local, sem alteração do TTL da sessão, e a operação deve registrar a aplicação e verificação da mesma configuração no projeto Supabase remoto. Relacionado a US-05.

#### RF-29. Testes de backend

Devem ser adicionados testes simulados ou de contrato cobrindo autorização, isolamento por hospital, somente pendentes, limite deslizante compartilhado, concorrência, reversão quando não houver emissão, erro operacional sem reversão quando o Auth já tiver emitido o link, idempotência, `404` para alvo inexistente/excluído/cross-tenant e `409` para usuário ativado. A invalidação do link anterior deve ser coberta separadamente pelo teste de integração real descrito em RF-31. Relacionado a US-02, US-04, US-06, US-07, US-08 e US-10. Integração: `backend/tests`, complementando `test_team_contracts.py` e os testes de autorização administrativa existentes.

#### RF-30. Testes de frontend

Devem ser adicionados testes cobrindo visibilidade por `activation_status`, abertura do modal, chamada do cliente, exibição e cópia do link, loading, `429` com reabilitação e `409` com remoção da ação. Relacionado a US-01, US-03, US-09 e US-10. Integração: `frontend/__tests__` seguindo o padrão de `admin-workflow-hooks-contracts.test.tsx`.

#### RF-31. Teste de integração do aceite

Um teste de integração real, separado dos testes simulados, deve usar um projeto Supabase controlado para gerar o link inicial, executar o reenvio com `recovery`, comprovar a rejeição do link anterior e comprovar a aceitação do link mais recente pelo fluxo `/auth/accept-invite`. A feature só pode declarar a invalidação do link anterior após esse teste passar. Relacionado a US-04.

## 4. Requisitos Não Funcionais

### Segurança e isolamento

#### RNF-01. Dupla camada de autorização

A operação deve ser protegida pela sessão e pelo papel no backend e pelas regras RLS ou controles equivalentes no banco. Esconder a ação no frontend não é controle de acesso suficiente. Validação mínima: sessão ausente, `doctor`, `manager` do tenant correto e identificador de outro hospital.

#### RNF-02. Isolamento multi-tenant

Nenhuma consulta, emissão, reserva de cota ou atualização relacionada ao reenvio pode usar um `hospital_id` diferente do hospital autoritativo da sessão. O teste deve cobrir alvo cross-tenant por path, corpo e query string.

#### RNF-03. Privilégio mínimo

`SUPABASE_SERVICE_ROLE_KEY`, o cliente de serviço e tokens de convite não podem ser expostos em rotas públicas, payloads indevidos, código client-side ou logs. O cliente administrativo deve permanecer restrito ao backend.

#### RNF-04. Não exposição de token em logs

Logs podem registrar o tipo de operação e o tipo de erro, mas não devem registrar URL completa, token, chave de serviço ou e-mail completo quando não for necessário. A sanitização deve ser preservada mesmo em erros.

#### RNF-05. Proteção contra abuso por alternância de gestor

A cota deve ser compartilhada no nível hospital e usuário convidado. Não pode ser possível obter quatro reenvios em 24 horas alternando gestores autorizados do mesmo hospital.

### Integridade e confiabilidade

#### RNF-06. Atomicidade da operação

A decisão da cota e o registro da operação devem ser atômicos dentro do backend/banco, mas a chamada ao Supabase Auth é uma operação externa e não participa da mesma transação. Falha antes de qualquer emissão reverte a reserva; se o Auth já emitiu o link e a resposta não puder ser processada ou sanitizada, a emissão conta como reenvio, a cota não é revertida e a rota retorna erro operacional. Não deve haver retry automático que gere outro link.

#### RNF-07. Consistência em concorrência

Sob solicitações simultâneas para o mesmo perfil, o resultado final deve respeitar o limite de 3. O teste deve executar chamadas concorrentes, e não somente chamadas sequenciais.

#### RNF-08. Estados HTTP estáveis

Os contratos devem distinguir `401`, `403`, `409`, `429` e falha de dependência. `Retry-After` é obrigatório em `429`, e a resposta de `409` por ativação não deve ser convertida em `429` ou erro genérico.

#### RNF-09. Falha sem efeito parcial

Falha do Supabase Auth sem emissão, ausência de token ou ausência de tipo antes de qualquer emissão deve reverter a reserva e não consumir cota. Se o Auth já tiver emitido o link, falha de resposta, extração ou sanitização retorna erro operacional, conta como reenvio e não reverte a cota. Em nenhum caso `activated_at` é alterado, e não há retry automático que gere outro link.

#### RNF-10. Invalidação verificável

A substituição do convite anterior deve ser validada por comportamento real do fluxo de aceite. A implementação não pode ser considerada concluída apenas porque dois links diferentes foram retornados.

### Performance e operação

#### RNF-11. Decisão de cota no backend

Contagem, janela de 24 horas e concorrência devem ser avaliadas no backend ou em uma operação controlada pelo banco. O frontend não pode calcular a cota com base na quantidade de cliques ou no estado da tabela.

#### RNF-12. Reuso de integrações existentes

O fluxo deve usar `fetchApi`, sessão por cookie, CSRF, `require_role`, helpers de URL e cliente Supabase já existentes. Não deve introduzir outro mecanismo de autenticação, proxy de token ou envio automático.

#### RNF-13. Expiração operacional documentada

A configuração global de 7 dias deve ser aplicada ao ambiente Supabase utilizado pela aplicação e registrada com o impacto sobre outros links de e-mail. `supabase/config.toml` deve manter `auth.email.otp_expiry = 604800` como referência/evidência local, sem alterar o TTL da sessão. A ausência de configuração operacional remota deve ser tratada como pendência de implantação, não como expiração local inventada pelo frontend.

#### RNF-14. Limpeza do controle de janela

O mecanismo de cota deve remover, ignorar ou expirar registros fora da janela de 24 horas sem exigir consulta indefinida de todo o histórico. A regra não exige exibição de histórico ao usuário.

#### RNF-15. Observabilidade sem dados sensíveis

Falhas devem seguir o tratamento centralizado do backend e registrar tipo de erro, operação e contexto técnico mínimo. O log não deve conter tokens, links completos, secrets ou dados pessoais além do necessário para diagnóstico.

### Usabilidade e acessibilidade

#### RNF-16. Ação contextual

A ação deve estar na linha do usuário pendente e não em uma ação global que exija redigitar o identificador ou o e-mail. O gestor deve conseguir distinguir reenvio de convite inicial.

#### RNF-17. Estados visíveis e verificáveis

Loading, sucesso, erro interno, usuário ativado e cota esgotada devem ter estados visuais e textos distintos. A cota esgotada deve informar o momento de reabilitação com base em `retryAfterSeconds` no `ApiError`, derivado de `Retry-After`.

#### RNF-18. Cópia manual resiliente

O controle de cópia deve manter a Clipboard API e o fallback já implementado, e o link exibido deve ser o link sanitizado retornado pela API. Nenhum link deve ser truncado no valor copiado.

#### RNF-19. Atualização após conflito

Depois de `409`, a interface não deve deixar uma ação habilitada para um perfil que já aparece como ativo. A linha deve ser recarregada ou atualizada de forma determinística.

#### RNF-20. Texto compatível com a regra vigente

Qualquer mensagem de validade do convite deve exibir 7 dias. Não pode haver simultaneamente uma mensagem de 24 horas no modal e uma regra de 7 dias no backend.

## 5. Matriz de rastreabilidade

- **Identificação e autorização:** US-01 e US-02. RF-01 a RF-06. RNF-01 a RNF-05. Código: `admin.py`, `middleware/auth.py`, `054_profiles_activated_at.sql` e `UsersTable.tsx`.
- **Emissão e aceite:** US-03, US-04 e US-05. RF-07 a RF-12, RF-27, RF-28 e RF-31. RNF-03, RNF-04, RNF-09, RNF-10, RNF-13 e RNF-20. Código: `admin.py`, `hospital.ts`, `accept-invite/page.tsx` e `supabase/config.toml`.
- **Cota e concorrência:** US-06, US-07 e US-08. RF-13 a RF-20. RNF-05 a RNF-11 e RNF-14. Código: `rate_limiter.py` como contraste, novas migrations ou RPCs e testes backend.
- **Interface e estados:** US-01, US-03, US-09 e US-10. RF-21 a RF-27 e RF-30. RNF-12 e RNF-16 a RNF-20. Código: `UsersTable.tsx`, `hospital.ts`, `client.ts` e testes frontend.
- **Validação:** US-02, US-04 e US-06 a US-10. RF-29 a RF-31. RNF-07, RNF-08 e RNF-10. Código: `backend/tests`, `frontend/__tests__` e teste de integração do aceite.

## 6. Fora do escopo desta entrega

- Envio automático por e-mail ou integração com WhatsApp, SMS ou outro canal.
- Papel `admin` como autorização de backend.
- Reenvio para usuários já ativados.
- Histórico de reenvios, data do último envio ou métricas de reenvio.
- Dashboard de consumo de cota.
- Configuração individual de expiração por convite.
- Fluxo de autenticação paralelo ao Supabase Auth e à página `/auth/accept-invite`.
- Alteração do convite inicial além do necessário para não consumir a cota de reenvio.
