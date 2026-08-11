# Resultados operacionais do PA

## 1. Contexto e base da análise

Este documento transforma o discovery da feature "Resultados operacionais do PA" em user stories e requisitos testáveis, considerando o estado atual do repositório SL Academy.

### 1.1 Escopo confirmado

- A feature é uma capacidade gerencial nova dentro de um projeto existente.
- O objetivo é permitir que um gestor acompanhe a associação observada entre a adesão a uma trilha obrigatória e desfechos operacionais agregados de casos iniciados no PA.
- A análise é agregada por setor, competência mensal e convênio.
- Equipes participam somente da composição da adesão do setor. Não haverá lançamento nem resultado operacional por equipe no MVP.
- Os desfechos são volume de casos, taxa de conversão de PA para internação, taxa de glosa de enfermaria e taxa de downgrade de UTI.
- O T0 é a primeira data em que pelo menos 70% dos profissionais ativos e elegíveis do setor concluíram integralmente a trilha da campanha selecionada.
- O gestor lança numeradores e denominadores manualmente dentro da SL Academy.
- O lançamento operacional é independente da campanha; a campanha participa somente da análise, do cálculo do T0 e do filtro de setores.
- O MVP não inclui importação de arquivos, integração externa, pacientes, prontuários, identificadores individuais, avaliação clínica individual, receita, margem, custo, meta automática, semáforo ou projeção.

### 1.2 Módulos e padrões existentes relevantes

| Área | Código existente | Relevância para a feature |
| --- | --- | --- |
| Aplicação FastAPI | `backend/main.py` | Registra routers sob `/api`; o novo domínio deve ser incluído aqui sem misturar o fluxo com o cockpit existente. |
| Autorização gerencial | `backend/middleware/auth.py`, `require_role("manager")` | Padrão de proteção das rotas gerenciais. Médicos não devem acessar o novo domínio. |
| Banco autenticado | `backend/core/database.py`, `get_db` | Cliente que preserva o token do usuário e permite que o RLS do Supabase seja aplicado. |
| Banco confiável | `backend/core/database.py`, `get_admin_db` | Deve ficar restrito a operações confiáveis, caso uma mutação transacional precise de RPC ou service role. Não deve ser exposto em rota pública. |
| Modelos | `backend/models/*.py` | Padrão de contratos Pydantic. A implementação deve usar Pydantic v2, `model_validate` e `model_dump`. |
| Serviços | `backend/services/*.py` | Regras de negócio ficam fora das rotas. `mandatory_campaign_service.py` e `team_service.py` são referências de organização. |
| Cockpit educacional | `backend/api/routes/manager.py`, `backend/services/manager_cockpit_service.py`, `backend/services/educational_risk_service.py` | Fornece padrões de consulta gerencial, mas não deve ser reutilizado diretamente para o T0, pois calcula conclusão por pares profissional-aula. |
| Campanhas obrigatórias | `backend/api/routes/mandatory_campaigns.py`, `backend/services/mandatory_campaign_service.py`, `backend/models/mandatory_campaigns.py` | Fornece campanha vinculada a trilha, escopos por setor/equipe, assignments materializados, status ativo e histórico de escopo. |
| Equipes e setores | `backend/api/routes/manager.py`, `backend/api/routes/teams.py`, `backend/services/team_service.py`, `backend/models/teams.py` | Fornece `hospital_sectors`, `hospital_teams` e `doctor_team_assignments`, incluindo setor, vínculo ativo e datas de início/fim. |
| Conclusão educacional | `backend/services/lesson_learning_service.py`, migration `045_lesson_completion_and_next_lesson.sql` | `lesson_completions` é a fonte de conclusão de aulas. A integralidade da trilha deve ser derivada por profissional, para a campanha selecionada. |
| Auditoria | `backend/services/audit_logger.py`, migration `031_immutable_audit_logs.sql` | Auditoria HMAC assinada e imutável para lançamentos, correções e anulações. O domínio também precisa de vínculo entre versões. |
| Indicadores genéricos | `backend/api/routes/indicators.py`, `backend/models/indicators.py`, `backend/services/indicators.py` | Não atende à feature: guarda nome, categoria, valor e data, suporta importação e soft delete, mas não possui as seis bases, dimensões, versões ou regras do PA. |
| Timezone hospitalar | migration `046_hospital_timezone.sql` | A competência atual e a validação contra competências futuras devem usar o fuso persistido em `hospitals.timezone`. |
| Frontend gerencial | `frontend/components/DashboardLayout.tsx`, `frontend/components/Sidebar.tsx` | A nova área deve entrar na navegação exclusiva de gestores e abrir no painel analítico. |
| Cliente frontend | `frontend/lib/api/manager.ts`, `frontend/lib/api/mandatory_campaigns.ts`, `frontend/lib/api/client.ts`, hooks SWR em `frontend/lib/hooks` | Padrão para cliente de API, adaptação de snake_case, invalidação de cache e carregamento gerenciado. |
| Testes | `backend/tests/test_manager_cockpit_contracts.py`, `backend/tests/test_manager_authorization.py`, `backend/tests/test_mandatory_campaign_contracts.py`, `frontend/__tests__/app/manager`, `frontend/e2e` | Devem orientar contratos backend, autorização, regras de campanha e fluxos gerenciais frontend. |

### 1.3 Lacunas identificadas no código atual

1. Não há entidade explícita para resultados operacionais do PA.
2. `indicators` não tem granularidade por setor, competência, convênio e versão, nem preserva os seis contadores necessários.
3. Não há cadastro de convênios identificado no schema atual.
4. Não há contrato explícito para T0 de conclusão integral por profissional em uma campanha específica.
5. O cockpit atual calcula uma taxa baseada em pares profissional-aula e não pode ser usado como T0 sem uma nova regra de domínio.
6. Não há cadeia de versões de lançamento com correção e anulação no domínio operacional.
7. A navegação gerencial atual não possui a área "Resultados do PA".

As lacunas acima são pontos de implementação derivados do escopo confirmado. Não são funcionalidades adicionais.

## 2. Personas e termos

- **Gestor autorizado:** usuário com `role = manager`, vinculado ao hospital atual, responsável por selecionar a campanha, lançar dados, corrigir ou anular versões, consultar histórico e administrar convênios.
- **Médico:** usuário com `role = doctor`. Não possui acesso à feature.
- **Campanha selecionada:** campanha obrigatória ativa, vinculada a uma trilha, pertencente ao hospital do gestor e usada como contexto único da adesão e do T0.
- **Lançamento vigente:** versão mais recente e não anulada da combinação setor, competência mensal e convênio.
- **Competência completa:** mês de calendário inteiro. O lançamento é mensal e não possui granularidade diária.
- **T0:** primeira data em que a proporção de profissionais ativos e elegíveis com conclusão integral da trilha chega a 70% ou mais.
- **Variação observada:** diferença em pontos percentuais entre taxas aplicáveis nos períodos antes e depois do T0. O termo não implica causalidade.

## 3. User Stories

### Domínio A: Acesso e navegação gerencial

#### US-01: Acessar a área de Resultados do PA

**Como** gestor autorizado, **quero** acessar uma área dedicada de Resultados do PA, **para** analisar a adesão educacional junto aos desfechos operacionais sem misturar o fluxo com o cockpit educacional.

**Critérios de aceitação**

- A navegação gerencial exibe a entrada "Resultados do PA" e aponta para uma rota própria da área.
- A entrada não aparece na navegação destinada a médicos.
- A entrada da área abre diretamente o painel analítico.
- A área oferece navegação local para Painel, Lançamentos, Histórico e Convênios.
- O acesso é negado para usuário com papel `doctor`, mesmo que a rota seja digitada diretamente.

**Referências existentes:** `frontend/components/DashboardLayout.tsx`, `frontend/components/Sidebar.tsx`, `backend/middleware/auth.py`, `backend/main.py`.

#### US-02: Selecionar o contexto da análise

**Como** gestor autorizado, **quero** selecionar uma campanha, um setor e um convênio, **para** carregar uma análise com contexto explícito e sem misturar bases diferentes.

**Critérios de aceitação**

- Campanha, setor e convênio são obrigatórios antes da consulta do painel.
- A lista de campanhas contém somente campanhas obrigatórias ativas, vinculadas a uma trilha e pertencentes ao hospital do gestor.
- A consulta de campanhas do contexto usa explicitamente `status=active`.
- A lista de setores é filtrada para setores ativos associados à campanha selecionada e pertencentes ao mesmo hospital.
- A lista de convênios contém somente convênios ativos cadastrados no hospital do gestor.
- O painel não carrega resultado quando qualquer um dos três filtros obrigatórios estiver vazio.
- O gestor consegue selecionar um único convênio por vez.
- Não existe opção de seleção múltipla ou agregado de todos os convênios no MVP.

**Referências existentes:** `backend/api/routes/mandatory_campaigns.py`, `backend/services/mandatory_campaign_service.py`, `backend/services/team_service.py`, `frontend/lib/api/mandatory_campaigns.ts`.

### Domínio B: Gestão de convênios

#### US-03: Gerenciar a lista de convênios

**Como** gestor autorizado, **quero** criar, ativar, desativar e consultar convênios do meu hospital, **para** usar apenas opções controladas nos lançamentos e no painel.

**Critérios de aceitação**

- O gestor consegue criar um convênio no escopo do próprio hospital.
- O gestor consegue ativar ou desativar um convênio do próprio hospital.
- Convênios de outro hospital não aparecem na lista e não podem ser manipulados por identificador.
- O formulário de lançamento usa seleção de convênio cadastrada e não aceita texto livre.
- Um convênio desativado não pode ser selecionado para novo lançamento ou análise.
- A alteração de status do convênio permanece auditável.

**Referências existentes:** padrão de rotas gerenciais em `backend/api/routes/manager.py`, modelos e serviço de equipes em `backend/models/teams.py` e `backend/services/team_service.py`, auditoria em `backend/services/audit_logger.py`.

### Domínio C: Lançamento mensal agregado

#### US-04: Criar lançamento operacional mensal

**Como** gestor autorizado, **quero** lançar os contadores agregados de um mês, setor e convênio, **para** registrar os resultados observados do PA sem informar dados de pacientes.

**Critérios de aceitação**

- O lançamento exige setor, competência mensal e convênio válidos no hospital do gestor. A campanha não faz parte do formulário nem da identidade do lançamento.
- O lançamento exige os seis contadores: atendimentos no PA, internações originadas no PA, solicitações de internação em enfermaria, glosas de enfermaria, solicitações de UTI e solicitações de UTI autorizadas como enfermaria.
- Os seis contadores aceitam somente inteiros não negativos.
- Zero informado é aceito e é diferente de ausência de lançamento.
- O lançamento não possui campos para paciente, prontuário ou identificador individual.
- A competência atual e competências passadas são aceitas.
- Competências futuras são rejeitadas segundo o fuso armazenado no hospital, não segundo o relógio do navegador.
- O lançamento é segmentado no nível de setor e não cria resultado por equipe.
- Se já existir versão vigente para a mesma combinação de setor, competência mensal e convênio, a criação comum falha com conflito e orienta o gestor a usar a ação explícita de correção.

**Referências existentes:** `backend/models/indicators.py` como contraste de contrato, `backend/core/database.py`, migration `046_hospital_timezone.sql`, modelos de setor em `backend/models/teams.py`.

#### US-05: Validar relações entre contadores

**Como** gestor autorizado, **quero** receber validação dos contadores antes de salvar, **para** impedir um lançamento operacional internamente inconsistente.

**Critérios de aceitação**

- O lançamento é rejeitado quando internações originadas no PA excedem atendimentos no PA.
- O lançamento é rejeitado quando glosas de enfermaria excedem solicitações de internação em enfermaria.
- O lançamento é rejeitado quando autorizações de UTI como enfermaria excedem solicitações de UTI.
- Um lançamento rejeitado não cria nem altera versão vigente.
- A resposta informa qual relação foi violada sem expor segredo ou dado sensível.

#### US-06: Restringir o escopo do lançamento e da análise

**Como** gestor autorizado, **quero** que o backend valide o escopo do lançamento e da análise no hospital atual, **para** não registrar dados fora do escopo autorizado.

**Critérios de aceitação**

- Campanhas arquivadas, inativas, sem trilha ou de outro hospital não podem ser usadas como contexto da análise.
- Para a análise, setores inativos, fora da campanha selecionada ou de outro hospital não podem ser usados.
- Para o lançamento independente da campanha, o setor deve estar ativo e pertencer ao hospital do gestor.
- Convênios inativos ou de outro hospital não podem ser usados.
- A validação ocorre na interface, na rota ou serviço backend e no banco por RLS ou restrições equivalentes.
- Alterar manualmente IDs no payload não permite contornar os filtros da interface.

**Referências existentes:** `require_role("manager")`, `get_db`, migration `040_mandatory_campaigns.sql`, migration `039_managerial_database_foundation.sql`.

### Domínio D: Versionamento, correção e anulação

#### US-07: Corrigir um lançamento vigente

**Como** gestor autorizado, **quero** corrigir um lançamento vigente informando um motivo, **para** ajustar um dado sem apagar a história do valor anterior.

**Critérios de aceitação**

- Somente a versão vigente mais recente da combinação setor, competência e convênio pode ser corrigida.
- A correção exige motivo não vazio.
- A correção cria uma nova versão e mantém a versão anterior imutável e consultável.
- A nova versão mantém vínculo explícito com a versão anterior.
- A nova versão passa pelas mesmas validações de contadores, escopo e competência do lançamento original.
- A autoria, a data, o motivo e os seis contadores da nova versão ficam no histórico.

**Referências existentes:** `backend/services/audit_logger.py`.

#### US-08: Anular um lançamento vigente

**Como** gestor autorizado, **quero** anular um lançamento vigente informando um motivo, **para** retirar um dado incorreto dos cálculos sem remover sua rastreabilidade.

**Critérios de aceitação**

- Somente a versão vigente mais recente pode ser anulada.
- A anulação exige motivo não vazio.
- A anulação cria uma nova versão vinculada à anterior.
- A versão de anulação repete os seis contadores da versão anterior.
- A versão de anulação é marcada como anulada e não vigente.
- A versão anulada não participa da agregação do painel.
- Nenhuma versão é fisicamente excluída.
- Autoria, data, motivo, tipo da alteração e cadeia de versões permanecem consultáveis.

**Referências existentes:** migration `031_immutable_audit_logs.sql`, `backend/services/audit_logger.py` e padrão de registros não destrutivos do domínio gerencial.

#### US-09: Consultar o histórico de versões

**Como** gestor autorizado, **quero** consultar o histórico de um lançamento, **para** entender cada alteração feita no dado operacional.

**Critérios de aceitação**

- O histórico exibe a cadeia de versões da combinação setor, competência mensal e convênio.
- Cada entrada exibe os seis contadores da versão anterior e da nova versão quando houver versão anterior.
- O histórico destaca quais contadores mudaram.
- Cada entrada exibe tipo da alteração, motivo, autoria, data e status vigente ou anulada.
- Versões anteriores são somente leitura.
- O histórico respeita o hospital do gestor e não retorna registros de outro tenant.

### Domínio E: Adesão educacional e T0

#### US-10: Consultar o estado do T0

**Como** gestor autorizado, **quero** visualizar o T0 da campanha e setor selecionados, **para** saber quando a comparação antes e depois se torna válida.

**Critérios de aceitação**

- O painel calcula a adesão por contagem de profissionais com conclusão integral da trilha dividida pelo total de profissionais ativos e elegíveis.
- Conclusão integral significa conclusão de todas as aulas da trilha pelo profissional, usando os registros de `lesson_completions` e a campanha selecionada.
- A elegibilidade considera vínculo ativo a uma equipe ativa do setor e inclusão em campanha obrigatória ativa vinculada à trilha.
- Médicos vinculados a mais de uma equipe do mesmo setor são contados uma única vez por `doctor_id`.
- Profissionais inativos ou sem vínculo ativo com a campanha não entram no denominador.
- Enquanto não houver profissionais elegíveis ou a proporção estiver abaixo de 70%, o painel exibe o estado explícito "T0 pendente" e nenhuma data de T0 é gravada.
- A elegibilidade é reavaliada dinamicamente até o primeiro atingimento em cada conclusão relevante e nas mudanças de atribuição ou de campanha.
- O T0 é a primeira data em que a proporção alcança pelo menos 70%, persistido com unicidade por hospital, campanha e setor.
- O primeiro atingimento é gravado atomicamente, com restrição única e lock transacional ou mecanismo equivalente de concorrência.
- O sistema não estima, projeta ou classifica resultados enquanto o T0 estiver pendente.
- Depois do primeiro alcance, o T0 permanece fixo mesmo se a composição ou a adesão mudar.
- Equipes influenciam a composição da população do setor, mas não aparecem como unidade de resultado operacional.

**Referências existentes:** `backend/services/manager_cockpit_service.py` como regra que não deve ser reutilizada sem adaptação, `backend/services/lesson_learning_service.py`, `backend/services/mandatory_campaign_service.py`, migration `045_lesson_completion_and_next_lesson.sql`, migration `040_mandatory_campaigns.sql`.

### Domínio F: Painel analítico e cálculos

#### US-11: Consultar os desfechos operacionais

**Como** gestor autorizado, **quero** ver volumes, denominadores, taxas e estado dos dados do contexto selecionado, **para** interpretar os resultados agregados do PA.

**Critérios de aceitação**

- A tabela exibe, para cada janela e indicador, numerador, denominador e percentual quando aplicável.
- O volume de casos corresponde aos atendimentos no PA.
- A taxa de conversão é calculada como internações originadas no PA dividido por atendimentos no PA.
- A taxa de glosa de enfermaria é calculada como glosas de enfermaria dividido por solicitações de internação em enfermaria.
- A taxa de downgrade de UTI é calculada como solicitações de UTI autorizadas como enfermaria dividido por solicitações de UTI.
- A taxa nunca é recebida como valor pronto no lançamento.
- Denominador zero exibe "não aplicável", mantém numerador e denominador visíveis e não gera percentual.
- Denominador zero não é convertido em zero e não gera inferência.

#### US-12: Comparar períodos antes e depois do T0

**Como** gestor autorizado, **quero** comparar períodos anteriores e posteriores ao T0, **para** observar mudanças nos desfechos associados à adesão à trilha.

**Critérios de aceitação**

- O gestor escolhe somente 30, 60 ou 90 dias.
- A janela de 30 dias compara uma competência completa antes contra uma competência completa depois do T0.
- A janela de 60 dias compara duas competências completas antes contra duas competências completas depois do T0.
- A janela de 90 dias compara três competências completas antes contra três competências completas depois do T0.
- A competência mensal que contém a data do T0 é excluída da comparação.
- Somente competências completas são usadas.
- Não há granularidade diária no lançamento para preencher uma janela parcial.
- A variação observada é exibida em pontos percentuais quando a taxa é aplicável nos dois períodos.
- A variação observada não é exibida quando um dos períodos tem denominador zero ou taxa não aplicável.
- A interface usa o rótulo "variação observada" e não afirma causalidade.
- A janela inicial do painel é 90 dias depois que o contexto obrigatório está completo.

#### US-13: Identificar lacunas de dados

**Como** gestor autorizado, **quero** saber quais competências necessárias estão pendentes, **para** distinguir ausência de dado de resultado igual a zero.

**Critérios de aceitação**

- Uma janela é marcada como incompleta quando falta lançamento vigente para qualquer competência exigida.
- A comparação do indicador afetado fica bloqueada até que todas as competências necessárias tenham lançamento vigente.
- O painel lista as competências pendentes.
- Um lançamento com contadores iguais a zero não é tratado como lacuna.
- O cálculo não preenche lacunas com zero.
- A ausência de uma competência em um indicador bloqueia somente o indicador afetado, quando os demais possuem dados completos.
- O painel separa visualmente dados disponíveis de comparação ainda não habilitada.

#### US-14: Ler a análise por tabela e gráficos

**Como** gestor autorizado, **quero** consultar uma tabela comparativa e gráficos simples, **para** obter precisão numérica e leitura temporal no mesmo painel.

**Critérios de aceitação**

- A tabela é a fonte primária e exibe, para cada indicador, numerador, denominador, taxa antes, taxa depois e variação em pontos percentuais.
- Cada indicador possui um gráfico de linha mensal separado, com eixo X por competência e eixo Y em percentual.
- O T0 é marcado entre as janelas antes e depois nos gráficos.
- Lacunas e denominador zero aparecem como quebra de série, sem interpolação.
- Quando a janela estiver incompleta ou a taxa não for aplicável, o estado correspondente é exibido no lugar do gráfico comparativo.
- Os gráficos usam os dados calculados do mesmo contexto e das mesmas versões vigentes da tabela.
- Não há semáforo, meta automática ou classificação bom/ruim.
- A visualização mantém o rótulo de associação observada e não apresenta interpretação causal.

### Domínio G: Vigência, seleção temporal e consistência

#### US-15: Consolidar somente a versão vigente

**Como** gestor autorizado, **quero** que o painel use somente a versão vigente mais recente de cada combinação, **para** evitar dupla contagem de correções e anulações.

**Critérios de aceitação**

- A agregação considera no máximo uma versão vigente por hospital, setor, competência mensal e convênio, sem incluir campanha na identidade do lançamento.
- Versões históricas não entram novamente no volume ou nas taxas.
- Versões anuladas não entram no cálculo.
- Correções passam a ser refletidas no painel após a nova versão vigente ser criada.
- O histórico continua exibindo as versões que não participam da agregação.

#### US-16: Usar o calendário do hospital

**Como** gestor autorizado, **quero** que a competência atual seja determinada pelo fuso do hospital, **para** que o sistema não aceite lançamentos futuros por diferença de horário do navegador.

**Critérios de aceitação**

- A validação da competência atual consulta `hospitals.timezone`.
- O horário local do navegador não define se a competência é futura.
- Competência passada e competência atual são aceitas.
- Competência futura no fuso do hospital é rejeitada.

## 4. Requisitos funcionais

### RF-A: Acesso, navegação e contexto

#### RF-01: Área gerencial dedicada

O sistema deve disponibilizar uma área dedicada "Resultados do PA", com painel, lançamentos, histórico e convênios, separada do cockpit educacional existente. Relacionado a US-01. Integração: adicionar a rota e a navegação gerencial em `frontend/components/DashboardLayout.tsx` e `frontend/components/Sidebar.tsx`, registrando o router backend em `backend/main.py`.

#### RF-02: Autorização por papel

Todas as rotas de Resultados do PA devem exigir `require_role("manager")`. Usuários `doctor` devem receber acesso negado tanto no backend quanto no frontend protegido. Relacionado a US-01. Integração: `backend/middleware/auth.py` e `ProtectedRoute` usado por `DashboardLayout`.

#### RF-03: Isolamento por hospital

Toda leitura e escrita deve usar o `hospital_id` da sessão do usuário e deve ser protegida por RLS no Supabase. As rotas desta feature devem usar cliente autenticado sujeito a RLS e não devem usar `get_admin_db()` para CRUD exposto ao gestor. Uma RPC só poderá ser usada se mantiver no banco a verificação de identidade, hospital e autorização. Relacionado a US-02, US-03, US-06 e US-09. Integração: `backend/core/database.py`, políticas nas migrations e dependência de sessão.

#### RF-04: Campanha válida

O backend deve aceitar somente campanha obrigatória ativa, vinculada a uma trilha, pertencente ao hospital atual e incluída no escopo selecionável pelo gestor. A consulta desta feature deve aplicar explicitamente `status=active`. Campanhas arquivadas, inativas, sem trilha ou de outro hospital devem ser rejeitadas como contexto de análise. Relacionado a US-02 e US-06. Integração: `mandatory_track_campaigns`, `mandatory_campaign_sector_scopes`, `mandatory_campaign_team_scopes`, `mandatory_campaign_assignments` e `backend/services/mandatory_campaign_service.py`.

#### RF-05: Setor válido

Para a análise, o backend deve aceitar somente setor ativo, pertencente ao hospital atual e associado ao escopo da campanha selecionada. Para lançamentos, deve aceitar somente setor ativo pertencente ao hospital atual, sem exigir campanha. Setor inativo, de outro hospital ou fora da campanha no contexto analítico deve ser rejeitado. Relacionado a US-02 e US-06. Integração: `hospital_sectors`, `hospital_teams`, `doctor_team_assignments` e `backend/services/team_service.py`.

#### RF-06: Convênio único no contexto

O sistema deve permitir selecionar um único convênio ativo por vez e deve rejeitar seleção múltipla ou agregado de todos os convênios no MVP. Relacionado a US-02 e US-03.

### RF-B: Cadastro de convênios

#### RF-07: Criar convênio no tenant

O sistema deve permitir ao gestor criar um convênio vinculado ao seu hospital. O identificador do hospital deve ser derivado da sessão ou validado contra ela, nunca confiado apenas no payload. Relacionado a US-03.

#### RF-08: Alterar status do convênio

O sistema deve permitir ao gestor ativar ou desativar convênio do próprio hospital. Convênio desativado não deve ser opção para novos lançamentos ou para análise. Relacionado a US-03.

#### RF-09: Restringir texto livre

O contrato de lançamento deve aceitar apenas o identificador de um convênio previamente cadastrado e ativo. Não deve existir campo textual livre para convênio. Relacionado a US-03 e US-04.

#### RF-10: Auditar gestão de convênio

Criação e alterações de status de convênio devem registrar autoria, hospital, recurso, data e mutação no mecanismo de auditoria aplicável. Relacionado a US-03. Integração: `backend/services/audit_logger.py` e `audit_logs_immutable`.

### RF-C: Lançamentos e validações

#### RF-11: Contrato dos seis contadores

O modelo de criação ou correção deve exigir os seis campos: `pa_attendances`, `pa_originated_admissions`, `inpatient_admission_requests`, `inpatient_denials`, `icu_requests` e `icu_authorized_as_inpatient`. Os nomes finais podem seguir a convenção do repositório, mas cada campo deve representar exatamente um dos seis contadores confirmados. Relacionado a US-04.

#### RF-12: Inteiros não negativos obrigatórios

Cada contador deve ser obrigatório, inteiro e maior ou igual a zero. Ausência de campo deve ser diferente de valor zero e deve invalidar o lançamento. Relacionado a US-04.

#### RF-13: Relações de consistência

O serviço e a camada de persistência devem impedir: internações originadas no PA maiores que atendimentos no PA; glosas de enfermaria maiores que solicitações de internação em enfermaria; autorizações de UTI como enfermaria maiores que solicitações de UTI. Relacionado a US-05.

#### RF-14: Competência mensal

Cada lançamento deve representar um mês completo de calendário para uma combinação de setor e convênio. O modelo não deve aceitar dia como granularidade operacional. Relacionado a US-04 e US-12.

#### RF-15: Competência permitida

O sistema deve permitir competências passadas e a competência atual, bloquear competências futuras e determinar a competência atual usando `hospitals.timezone`. Relacionado a US-04 e US-16. Integração: migration `046_hospital_timezone.sql`.

#### RF-16: Sem dados individuais

O contrato de lançamento, o schema do domínio e as respostas do painel não devem receber nem expor paciente, prontuário ou identificador individual. Relacionado a US-04 e US-11.

#### RF-17: Unidade operacional por setor

O sistema deve persistir e consultar resultados no nível agregado do setor. A equipe pode ser usada para compor a população educacional do setor, mas não deve ser uma dimensão de resultado no MVP. Relacionado a US-04, US-10 e US-14.

### RF-D: Versionamento e auditoria

#### RF-18: Nova versão para correção

Correção de lançamento deve inserir nova versão vinculada à anterior, sem update destrutivo da versão histórica. Somente a versão vigente mais recente pode ser corrigida. A correção deve usar lock transacional ou concorrência otimista para não bifurcar a cadeia quando a versão atual mudar durante a operação. Relacionado a US-07 e US-15.

#### RF-19: Nova versão para anulação

Anulação deve inserir nova versão vinculada à anterior, repetir os seis contadores da versão anterior, marcar a nova versão como anulada e removê-la da vigência. Nenhum registro deve ser excluído fisicamente. Relacionado a US-08 e US-15.

#### RF-20: Motivo obrigatório

Correção e anulação devem rejeitar motivo ausente, vazio ou composto somente por espaços. O motivo deve ser salvo na nova versão e no evento de auditoria. Relacionado a US-07, US-08 e US-09.

#### RF-21: Cadeia de versões

Cada versão deve manter referência à versão anterior, tipo da mutação, autoria, data, motivo, status de vigência e contadores registrados. Relacionado a US-07, US-08 e US-09.

#### RF-22: Versão vigente única

Para cada combinação de hospital, setor, competência e convênio, a agregação deve selecionar somente a versão vigente mais recente. A implementação deve impedir duas versões vigentes concorrentes para a mesma combinação por restrição no banco. A criação comum de combinação já vigente deve retornar conflito e orientar a correção explícita; a correção deve usar lock transacional ou concorrência otimista para não bifurcar a cadeia. Relacionado a US-04, US-07 e US-15.

#### RF-23: Auditoria imutável assinada

Lançamento, correção, anulação, criação e alteração de status de convênio devem gerar evento compatível com `AuditLogger`, incluindo ator, hospital, recurso, valores anterior e novo, IP quando disponível, data e assinatura HMAC. Relacionado a US-03, US-07, US-08 e US-09. Integração: `backend/services/audit_logger.py` e migration `031_immutable_audit_logs.sql`.

### RF-E: Adesão e T0

#### RF-25: População elegível

O cálculo deve incluir somente profissional ativo e elegível, com vínculo ativo a equipe ativa do setor e inclusão em campanha obrigatória ativa vinculada à trilha selecionada. Médicos presentes em mais de uma equipe do mesmo setor devem ser deduplicados por `doctor_id`. Profissional inativo ou sem vínculo ativo com a campanha fica fora do denominador. Relacionado a US-10. Integração: `profiles`, `doctor_team_assignments`, `mandatory_campaign_assignments` e escopos de campanha.

#### RF-26: Conclusão integral por profissional

Para cada profissional elegível, o sistema deve considerar concluída a trilha somente quando todas as aulas não excluídas da trilha possuírem registro correspondente em `lesson_completions` para aquele profissional e hospital. Relacionado a US-10. Integração: migration `045_lesson_completion_and_next_lesson.sql`.

#### RF-27: Percentual de adesão do T0

O percentual do T0 deve ser calculado como quantidade de profissionais elegíveis com conclusão integral dividida pela quantidade total de profissionais ativos e elegíveis. O cálculo não deve usar média de conclusão individual, proporção de aulas ou a taxa de pares profissional-aula do cockpit atual. Relacionado a US-10. Integração: `backend/services/manager_cockpit_service.py` deve ser tratado apenas como referência de comportamento existente, não como fonte direta do T0.

#### RF-28: Primeiro atingimento de 70%

O sistema deve reavaliar a adesão em cada conclusão relevante e nas mudanças de atribuição ou campanha até localizar a primeira data em que a adesão seja maior ou igual a 70%. O marco deve ser persistido como T0 da combinação de hospital, campanha e setor com unicidade. Enquanto não houver profissionais elegíveis ou atingimento, deve retornar estado pendente e não gravar data. Relacionado a US-10.

#### RF-29: T0 fixo

Depois de persistido o primeiro T0, alterações posteriores em composição, assignments ou adesão não devem recalcular nem mover a data do marco. A gravação do primeiro atingimento deve ser atômica e protegida por restrição única e lock transacional ou mecanismo equivalente. Relacionado a US-10.

#### RF-30: Estado pendente sem inferência

Quando não houver profissionais elegíveis ou T0, o painel deve exibir "T0 pendente", disponibilizar dados lançados e bloquear a comparação antes/depois. Não deve estimar, projetar ou classificar resultados. Relacionado a US-10 e US-13.

### RF-F: Cálculos do painel

#### RF-31: Volume de casos

O volume de casos do painel deve usar o contador de atendimentos no PA, agregando somente versões vigentes do contexto selecionado. Relacionado a US-11 e US-15.

#### RF-32: Taxa de conversão

A taxa de conversão deve ser calculada como `pa_originated_admissions / pa_attendances`. O painel deve preservar os dois contadores junto do resultado. Relacionado a US-11.

#### RF-33: Taxa de glosa

A taxa de glosa de enfermaria deve ser calculada como `inpatient_denials / inpatient_admission_requests`, preservando numerador e denominador. Relacionado a US-11.

#### RF-34: Taxa de downgrade de UTI

A taxa de downgrade de UTI deve ser calculada como `icu_authorized_as_inpatient / icu_requests`, preservando numerador e denominador. Relacionado a US-11.

#### RF-35: Denominador zero

Quando o denominador de qualquer taxa for zero, o resultado deve ser `não aplicável`, sem percentual numérico, sem conversão para zero e sem variação observada. Numerador e denominador continuam visíveis. Relacionado a US-11 e US-12.

#### RF-36: Seleção de janela

O painel deve oferecer somente janelas de 30, 60 e 90 dias, iniciando em 90 dias por padrão após campanha, setor e convênio serem selecionados. Relacionado a US-12.

#### RF-37: Competência do T0 fora da comparação

A competência mensal que contém a data do T0 deve ser excluída das janelas antes e depois. Relacionado a US-12.

#### RF-38: Competências completas

As janelas devem ser compostas por competências mensais completas: uma antes e uma depois para 30 dias, duas antes e duas depois para 60 dias, três antes e três depois para 90 dias. Meses parciais não podem ser usados. Relacionado a US-12.

#### RF-39: Bloqueio por lacuna

Se faltar uma versão vigente para qualquer competência exigida de um indicador, o indicador deve retornar estado de janela incompleta, listar as competências pendentes e não apresentar comparação. O sistema não deve preencher a ausência com zero. Relacionado a US-13.

#### RF-40: Variação observada

Quando a taxa for aplicável nos dois períodos, o painel deve calcular a diferença em pontos percentuais entre depois e antes. Se qualquer período tiver denominador zero ou taxa não aplicável, a variação deve ficar indisponível. Relacionado a US-12.

#### RF-41: Rótulo não causal

O painel, a API e os modelos de apresentação devem usar "variação observada" e não devem afirmar que a trilha causou o resultado. Relacionado a US-12 e US-14.

#### RF-42: Tabela e gráficos consistentes

O painel deve fornecer uma tabela comparativa primária com numerador, denominador, taxa antes, taxa depois e variação em pontos percentuais para cada indicador. Deve fornecer um gráfico de linha mensal separado por indicador, com competência no eixo X, percentual no eixo Y e T0 marcado entre as janelas. Lacunas e denominador zero devem quebrar a série sem interpolação; janela incompleta ou taxa não aplicável deve exibir o estado correspondente no lugar do gráfico comparativo. Tabela e gráficos devem derivar da mesma resposta calculada. Relacionado a US-14.

#### RF-43: Ausência de classificação automática

O MVP não deve criar metas automáticas, semáforo ou classificação bom/ruim. Relacionado a US-14.

### RF-G: Contratos frontend e integração

#### RF-44: Cliente de API dedicado

O frontend deve possuir um cliente dedicado para o domínio de Resultados do PA, seguindo o padrão de `frontend/lib/api/manager.ts`, `frontend/lib/api/mandatory_campaigns.ts` e `frontend/lib/api/client.ts`, com adaptação dos contratos backend sem misturar os tipos do indicador genérico.

#### RF-45: Cache por contexto

As consultas do painel e histórico devem ser identificadas por campanha, setor, convênio e janela. Após lançar, corrigir, anular ou alterar convênio, os dados afetados devem ser invalidados seguindo o padrão de cache/SWR existente. Relacionado a US-07, US-08, US-11 e US-13.

#### RF-46: Estados explícitos no frontend

O frontend deve distinguir carregamento, erro, dados disponíveis, T0 pendente, janela incompleta, taxa não aplicável e comparação indisponível. Relacionado a US-10, US-11 e US-13.

#### RF-47: Histórico somente leitura

O cliente frontend deve habilitar correção ou anulação apenas para a versão vigente mais recente e apresentar versões anteriores somente para consulta. Relacionado a US-07, US-08 e US-09.

## 5. Requisitos não funcionais

### RNF-A: Segurança e privacidade

#### RNF-01: Autorização em duas camadas

O acesso deve ser validado no backend por sessão e papel e no banco por RLS. Esconder o item de navegação não é controle de acesso suficiente. Validação: testes de rota com usuário gestor, médico e sessão sem autenticação.

#### RNF-02: Isolamento multi-tenant

Nenhuma leitura, escrita, filtro, versão, convênio, campanha ou histórico pode atravessar `hospital_id`. Validação: testes com IDs de outro hospital no payload e consultas autenticadas em hospitais diferentes.

#### RNF-03: Privilégio mínimo

`SUPABASE_SERVICE_ROLE_KEY` e `get_admin_db` não podem aparecer em rota pública ou contrato frontend. Se uma RPC confiável for necessária para mutação atômica, sua execução deve ser explicitamente concedida apenas ao papel confiável, seguindo o padrão das migrations de campanhas e completion.

#### RNF-04: Privacidade por agregação

O domínio não deve armazenar ou retornar paciente, prontuário ou identificador individual. Os dados operacionais devem ser somente os seis contadores agregados e suas dimensões permitidas.

#### RNF-05: Auditoria verificável

As mutações devem produzir eventos HMAC assinados e imutáveis, com autor, hospital, recurso, valores anterior e novo, data, motivo quando aplicável e IP quando disponível. A remoção física do log deve ser bloqueada.

### RNF-B: Integridade e confiabilidade

#### RNF-07: Integridade transacional

Uma correção ou anulação deve persistir de forma consistente a nova versão, a relação com a versão anterior, o status de vigência e a auditoria. Falha parcial não pode deixar uma nova versão vigente sem histórico correspondente.

#### RNF-08: Histórico imutável

Versões anteriores não devem ser alteradas nem excluídas por operações do produto. A única forma de alterar o estado de um lançamento vigente é criar nova versão.

#### RNF-09: Regras no backend e banco

Regras críticas de tenant, status, versão vigente, contadores não negativos e relações entre numerador e denominador devem ser verificadas no backend e reforçadas no banco quando aplicável. O frontend não é a única camada de validação.

#### RNF-10: Consistência entre tabela e gráficos

Tabela e gráficos devem consumir o mesmo conjunto de versões vigentes e os mesmos resultados calculados para o contexto selecionado. Não pode haver uma fonte de cálculo distinta para cada visualização.

#### RNF-11: Estados sem inferência

O sistema deve preservar a diferença entre zero informado, denominador zero e ausência de lançamento. Nenhum desses estados pode ser convertido implicitamente em uma taxa ou resultado disponível.

### RNF-C: Performance e operação

#### RNF-12: Cálculo no backend

Validação de escopo, T0, seleção de versões vigentes, janelas, taxas e variações devem ocorrer no backend ou em consulta/RPC controlada no banco. O frontend não deve reconstruir regras críticas a partir de contadores brutos.

#### RNF-13: Granularidade mensal

O modelo operacional deve permanecer mensal e não deve introduzir lançamentos diários para compensar janelas que intersectam parte de um mês. A aplicação deve sinalizar a janela incompleta conforme as regras de competência.

#### RNF-14: Uso dos padrões de cache existentes

Consultas de painel e listas devem seguir o padrão de cache/SWR já usado no frontend e no backend quando aplicável, com invalidação após mutações. O discovery não definiu uma meta numérica de latência; qualquer SLO de tempo de resposta deve ser definido separadamente antes da implementação.

#### RNF-15: Observabilidade sem dados sensíveis

Falhas devem seguir o tratamento centralizado do backend e os logs estruturados existentes, registrando tipo de erro e contexto técnico sem tokens, secrets, emails completos, pacientes ou valores sensíveis desnecessários.

### RNF-D: Usabilidade e clareza analítica

#### RNF-16: Contexto explícito

O painel deve manter visíveis campanha, setor, convênio, janela, estado do T0 e estado de completude dos dados usados na consulta.

#### RNF-17: Distinção de estados

Dados disponíveis, T0 pendente, janela incompleta, taxa não aplicável e variação indisponível devem ter apresentação textual explícita e não depender apenas de cor.

#### RNF-18: Precisão numérica na tabela

A tabela deve ser a fonte de referência para numeradores, denominadores, percentuais e pontos percentuais. Gráficos são auxiliares de leitura e não podem substituir os valores precisos.

#### RNF-19: Linguagem não causal

Textos, títulos, legendas, tooltips, rótulos da API apresentados ao usuário e estados de variação devem usar linguagem de associação observada. Não devem afirmar efeito, impacto causal ou classificação de desempenho.

## 6. Matriz resumida de rastreabilidade

| Domínio | User stories | Requisitos principais | Código existente relacionado |
| --- | --- | --- | --- |
| Acesso e navegação | US-01, US-02 | RF-01 a RF-06, RNF-01, RNF-02 | `DashboardLayout.tsx`, `Sidebar.tsx`, `main.py`, `middleware/auth.py` |
| Convênios | US-03 | RF-07 a RF-10, RF-23, RNF-05 | `manager.py`, `team_service.py`, `audit_logger.py` |
| Lançamentos | US-04, US-05, US-06, US-16 | RF-11 a RF-17, RF-25, RNF-07, RNF-09, RNF-13 | `models/indicators.py` como contraste, `models/teams.py`, `046_hospital_timezone.sql` |
| Versionamento | US-07, US-08, US-09, US-15 | RF-18 a RF-23, RF-45, RF-47, RNF-05 a RNF-08 | `mandatory_campaign_service.py`, `031_immutable_audit_logs.sql` |
| Adesão e T0 | US-10 | RF-25 a RF-30, RNF-12 | `lesson_learning_service.py`, `mandatory_campaign_service.py`, `045_lesson_completion_and_next_lesson.sql`, `manager_cockpit_service.py` |
| Painel e cálculos | US-11, US-12, US-13, US-14 | RF-31 a RF-43, RF-46, RNF-10 a RNF-19 | `manager_cockpit_service.py` como referência parcial, hooks SWR e componentes manager |

## 7. Regras que devem ser preservadas na implementação

- Não reutilizar a tabela `indicators` genérica como substituta do domínio versionado de resultados do PA.
- Não reutilizar a taxa atual do cockpit como T0, pois ela é baseada em pares profissional-aula e não em conclusão integral por profissional.
- Não calcular taxa a partir de valores prontos enviados pelo gestor.
- Não aceitar mês futuro, mês parcial ou preenchimento automático de lacuna.
- Não transformar denominador zero em zero percentual.
- Não misturar convênios, setores fora da campanha ou hospitais diferentes.
- Não criar resultados operacionais por equipe no MVP.
- Não exibir pacientes ou identificadores individuais.
- Não apresentar metas, semáforos, projeções ou causalidade.
- Não apagar versões históricas nem logs de auditoria.

## 8. Escopo explicitamente fora do MVP

- Importação de arquivos.
- Integração com sistemas externos.
- Painel de receita, margem ou custo por paciente.
- Avaliação clínica individual.
- Dados de pacientes, prontuários e identificadores individuais.
- Resultado operacional por equipe.
- Comparação entre múltiplas campanhas ou atribuição entre trilhas diferentes.
- Seleção múltipla de convênios ou visão agregada de todos os convênios.
- Granularidade diária.
- Projeções antes do T0 ou por competências futuras.
- Metas automáticas, semáforos e classificação de resultado.
