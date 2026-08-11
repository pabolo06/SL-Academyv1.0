# Resultados operacionais do PA

## 1. Contexto e análise do repositório

Este documento transforma o discovery de Resultados operacionais do PA em user stories e requisitos testáveis, considerando que a SL Academy já existe e que a implementação deve estender os contratos atuais.

### 1.1 Escopo confirmado

- O usuário principal é o gestor do hospital.
- O MVP acompanha resultados agregados de linhas de cuidado iniciadas no pronto atendimento, relacionados à participação em uma trilha obrigatória.
- Internações eletivas e solicitações originadas fora do PA ficam fora da análise.
- O lançamento é manual, mensal, agregado por setor e convênio, sem intervalo customizado e sem rateio de competência parcial.
- Cada lançamento contém somente seis contadores: atendimentos de PA, internações originadas no PA, solicitações de enfermaria originadas no PA, internações de enfermaria glosadas, solicitações de UTI originadas no PA e casos de UTI autorizada como enfermaria.
- O painel exibe os seis contadores e três taxas derivadas, sem classificar o resultado como bom ou ruim.
- A comparação usa o T0 da campanha obrigatória da trilha, comunica variação observada e não afirma causalidade.
- O lançamento não possui `campaign_id`; campanha, setor e convênio são contexto da análise e do cálculo do T0.
- Toda operação é restrita ao `hospital_id` da sessão e ao papel `manager`.
- Receita, margem, custo por paciente, integração externa, importação de arquivos, dados clínicos individuais e resultado por equipe estão fora do MVP.

### 1.2 Código existente relevante

- **Registro da aplicação:** `backend/main.py` inclui os routers FastAPI sob `/api`; o novo router deve ser registrado separadamente do cockpit e dos indicadores genéricos.
- **Sessão e autorização:** `backend/middleware/auth.py` e `backend/utils/session.py` usam `require_role("manager")` e a sessão existente `sl_academy_session`.
- **Banco autenticado:** `backend/core/database.py` usa `get_db` para preservar o token e aplicar RLS; `get_admin_db` é reservado para operações confiáveis.
- **Gestão atual:** `backend/api/routes/manager.py`, `backend/services/team_service.py` e `backend/models/teams.py` fornecem setores, equipes, atribuições, auditoria de mutações e validação por hospital.
- **Campanhas obrigatórias:** `backend/api/routes/mandatory_campaigns.py`, `backend/services/mandatory_campaign_service.py` e `backend/models/mandatory_campaigns.py` fornecem campanha vinculada a trilha, escopos, overrides, assignments e estados ativo ou arquivado.
- **Atribuições temporais:** migrations `039`, `043` e `044` usam `started_at`, `ended_at`, eventos e RPCs transacionais de reconciliação.
- **Conclusão educacional:** `backend/services/lesson_learning_service.py` e migration `045_lesson_completion_and_next_lesson.sql` usam `complete_lesson_atomic` para gravar `lesson_completions` com tenant, origem e idempotência. Essa idempotência pertence ao fluxo educacional existente; o domínio Resultados do PA não adota `Idempotency-Key` nem replay.
- **Auditoria:** `backend/services/audit_logger.py` e migration `031_immutable_audit_logs.sql` oferecem HMAC, valores anterior e novo, ator, hospital, timestamp e tabela imutável.
- **Indicadores genéricos:** `backend/api/routes/indicators.py`, `backend/models/indicators.py` e `backend/services/indicators.py` servem apenas como contraste e não representam o contrato do PA.
- **Fuso do hospital:** migration `046_hospital_timezone.sql` deve ser usada para validar competência atual, passada ou futura.
- **Cockpit gerencial:** `backend/api/routes/manager.py`, `backend/services/manager_cockpit_service.py` e `backend/services/educational_risk_service.py` são referência gerencial, mas a taxa atual não é fonte do T0.
- **Navegação gerencial:** `frontend/components/DashboardLayout.tsx`, `frontend/components/Sidebar.tsx` e `frontend/components/MobileDrawer.tsx` devem receber a entrada protegida para gestores.
- **Cliente frontend:** `frontend/lib/api/client.ts`, `manager.ts`, `mandatory_campaigns.ts` e `teams.ts` definem autenticação, adaptação snake case, idempotency key, origem e erros. A geração factual de chave no cliente não se aplica ao domínio Resultados do PA, que não adota `Idempotency-Key` nem replay.
- **Cache e dados:** `frontend/lib/cache.ts`, `frontend/lib/hooks/useManagerData.ts` e `frontend/lib/api/query.ts` orientam chaves por contexto, SWR e invalidação.
- **Testes:** `backend/tests/test_manager_authorization.py`, `test_mandatory_campaign_mutations.py`, `test_lesson_completion_contracts.py`, `frontend/__tests__/app/manager` e `frontend/e2e` orientam contratos e fluxos.

### 1.3 Lacunas identificadas

1. Não há entidade para resultados operacionais do PA.
2. Não há cadastro de convênios por hospital.
3. A tabela `indicators` não tem os seis contadores, competência mensal, setor, convênio ou cadeia de versões exigidos.
4. Não há entidade ou RPC para fixar o primeiro T0 por hospital, campanha obrigatória e setor.
5. Não há contrato para correção, anulação e reabertura de lançamentos com ponteiro de versão vigente.
6. Não há tela, rota ou cliente frontend para `/manager/pa-results`.

Essas lacunas são pontos de implementação do escopo confirmado. Não representam funcionalidades adicionais.

### 1.4 Termos

- **Gestor autorizado:** usuário com `role = manager` pertencente ao hospital da sessão.
- **Contexto analítico:** campanha obrigatória, setor, convênio e janela selecionados pelo gestor.
- **Contexto operacional:** hospital, setor, competência mensal e convênio. Não inclui campanha.
- **Versão vigente:** versão `active` apontada pelo contexto e usada na análise.
- **Versão anulada:** versão `void`, fora da vigência e fora da análise.
- **T0:** primeira data em que a adesão de profissionais ativos e elegíveis alcança 70% ou mais.
- **Variação observada:** diferença calculada entre períodos antes e depois, sem atribuição causal.

## 2. User Stories

### Domínio A: Acesso, navegação e contexto

#### US-01: Acessar a área de Resultados do PA

Como gestor autorizado, quero acessar uma área própria de Resultados do PA, para acompanhar a análise sem misturá-la ao cockpit educacional atual.

**Critérios de aceitação**

- A navegação gerencial exibe a entrada Resultados do PA apontando para `/manager/pa-results`.
- A entrada não aparece para médicos.
- A rota canônica abre o painel analítico.
- A área oferece navegação local para Painel, Lançamentos, Histórico e Convênios.
- As subrotas são `/manager/pa-results/entries`, `/manager/pa-results/history` e `/manager/pa-results/insurance-plans`.
- Médico ou usuário sem sessão recebe acesso negado também ao digitar a URL diretamente.

**Referências:** `frontend/components/DashboardLayout.tsx`, `frontend/components/Sidebar.tsx`, `backend/main.py`, `backend/middleware/auth.py`.

#### US-02: Selecionar contexto analítico reproduzível

Como gestor autorizado, quero selecionar explicitamente campanha, setor, convênio e janela, para carregar uma análise sem misturar contextos.

**Critérios de aceitação**

- Campanha, setor e convênio são obrigatórios para requisitar a análise.
- A janela padrão é 90 dias e as opções disponíveis são somente 30, 60 e 90 dias.
- Apenas um convênio pode ser selecionado por vez.
- Sem campanha, setor e convênio completos, a tela mostra os seletores e estado vazio neutro, sem requisitar métricas.
- Campanha, setor, convênio e janela são persistidos na query string.
- Ao recarregar ou compartilhar a URL, o mesmo contexto é restaurado.
- O seletor lista campanhas ativas elegíveis, mesmo quando ainda não há histórico.
- Campanhas inativas aparecem somente se possuírem histórico ou T0, identificadas como inativas e somente para consulta.
- Setores e convênios inativos aparecem somente quando houver histórico pertinente, podem ser usados para consulta histórica somente leitura e ficam bloqueados para novos lançamentos ou mutações.

**Referências:** `backend/api/routes/mandatory_campaigns.py`, `backend/services/mandatory_campaign_service.py`, `backend/services/team_service.py`, `frontend/lib/api/mandatory_campaigns.ts`, `frontend/lib/api/query.ts`.

#### US-03: Consultar histórico com filtros reproduzíveis

Como gestor autorizado, quero filtrar o histórico por setor, convênio, competência, tipo de mutação e status, para localizar uma cadeia específica sem perder a consulta ao recarregar a página.

**Critérios de aceitação**

- Sem setor ou convênio na query string, a tela mostra somente seletores e filtros.
- Os filtros de competência, tipo de mutação e status são opcionais e combináveis.
- A query string persiste setor, convênio, competência, tipo e status.
- O histórico ordena versões da mais recente para a mais antiga.
- A rota permite consultar cadeias cuja última versão seja `void`.
- A consulta continua disponível para gestor do mesmo hospital após desativação de campanha, setor ou convênio.

**Referências:** `frontend/lib/api/client.ts`, `frontend/lib/api/query.ts`, padrão de leitura gerencial em `frontend/app/manager/cockpit/page.tsx`.

### Domínio B: Convênios

#### US-04: Cadastrar convênio do hospital

Como gestor autorizado, quero cadastrar um convênio com nome controlado, para usá-lo em lançamentos mensais e análises por fonte pagadora.

**Critérios de aceitação**

- O convênio é criado no hospital da sessão e inicia como `ativo`.
- O nome normalizado remove espaços periféricos e compara sem distinção de maiúsculas e minúsculas.
- Dois convênios com o mesmo nome normalizado não coexistem no mesmo hospital.
- O nome de exibição informado é preservado.
- Não existe código externo ou alteração de nome no MVP.
- O novo convênio fica imediatamente disponível para lançamento e seleção analítica no mesmo hospital.
- A criação gera auditoria imutável com autor, timestamp e valores criados, sem exigir justificativa.

**Referências:** padrão de mutações em `backend/api/routes/manager.py`, `backend/services/team_service.py`, `backend/services/audit_logger.py`.

#### US-05: Desativar e reativar convênio

Como gestor autorizado, quero desativar e reativar um convênio com justificativa, para controlar sua disponibilidade sem perder o histórico.

**Critérios de aceitação**

- Desativação e reativação exigem confirmação explícita e justificativa não vazia.
- Convênio desativado não recebe novo lançamento, não recebe correção, anulação ou reabertura e não pode iniciar nova análise ativa.
- Histórico e snapshots anteriores permanecem consultáveis.
- A reativação só libera novas operações quando campanha, setor e convênio estiverem ativos no mesmo hospital.
- A reativação não altera, recalcula ou move T0.
- Cada mudança de status registra autor, timestamp, valores anterior e novo, justificativa e contexto na auditoria.

**Referências:** `backend/services/audit_logger.py`, migration `031_immutable_audit_logs.sql`, padrão de status em `hospital_sectors` e `hospital_teams` da migration `039_managerial_database_foundation.sql`.

### Domínio C: Lançamento mensal

#### US-06: Criar lançamento operacional agregado

Como gestor autorizado, quero lançar os contadores de uma competência, setor e convênio, para registrar os resultados mensais do PA sem dados individuais.

**Critérios de aceitação**

- O formulário exige setor ativo, convênio ativo e competência válida do hospital.
- Campanha e T0 não são necessários para criar o lançamento.
- O formulário exige os seis contadores, inclusive quando o valor é zero.
- Os seis campos aceitam apenas inteiros não negativos.
- A competência é armazenada como o primeiro dia do mês.
- Competências passadas e a competência atual são aceitas.
- Competência futura é rejeitada usando `hospitals.timezone`.
- Não existem campos de paciente, prontuário, CPF, diagnóstico, fonte ou observação.
- A identidade única do lançamento é hospital, setor, competência mensal e convênio.
- Se já houver versão vigente, a criação comum retorna conflito e direciona o gestor para correção explícita.

**Referências:** `backend/models/indicators.py` como contraste, `backend/models/teams.py`, migration `046_hospital_timezone.sql`, `backend/core/database.py`.

#### US-07: Validar consistência dos contadores

Como gestor autorizado, quero receber validação específica dos contadores antes da gravação, para impedir dados operacionais internamente inconsistentes.

**Critérios de aceitação**

- O lançamento é rejeitado quando internações originadas no PA excedem atendimentos de PA.
- O lançamento é rejeitado quando glosas de enfermaria excedem solicitações de enfermaria.
- O lançamento é rejeitado quando casos de UTI autorizada como enfermaria excedem solicitações de UTI.
- A validação ocorre no formulário, no backend e no banco ou RPC de persistência.
- Falha em qualquer validação não cria nem altera versão.
- A mensagem identifica a relação violada sem expor segredo ou dado sensível.

### Domínio D: Versionamento, mutações e histórico

#### US-08: Corrigir lançamento vigente

Como gestor autorizado, quero corrigir um lançamento vigente com justificativa, para ajustar um valor mantendo a versão anterior consultável.

**Critérios de aceitação**

- A correção exige confirmação explícita, revisão dos seis contadores e motivo não vazio.
- Somente a versão vigente mais recente pode ser corrigida.
- A correção cria nova versão `active` vinculada à versão imediatamente anterior.
- A versão anterior permanece imutável.
- A nova versão passa por todas as validações do lançamento inicial.
- A cadeia mantém autoria, motivo, timestamps, valores anteriores e novos e campos alterados.
- A análise passa a usar a nova versão vigente após a transação.

**Referências:** transações e conflitos em `backend/api/routes/mandatory_campaigns.py`, `backend/services/mandatory_campaign_service.py` e `frontend/lib/api/client.ts`.

#### US-09: Anular lançamento vigente

Como gestor autorizado, quero anular um lançamento vigente com justificativa, para removê-lo dos cálculos sem apagar sua rastreabilidade.

**Critérios de aceitação**

- A anulação exige modal de confirmação, revisão dos dados aplicáveis e justificativa não vazia.
- Somente a versão vigente mais recente pode ser anulada.
- A anulação cria uma versão append-only do tipo `void`, vinculada à versão imediatamente anterior.
- A versão `void` repete os seis contadores e não é vigente.
- O ponteiro de versão vigente fica nulo após a anulação.
- Nenhuma versão ou auditoria é excluída fisicamente.
- O contexto não entra na análise até uma reabertura explícita.

#### US-10: Reabrir lançamento anulado

Como gestor autorizado, quero reabrir um lançamento anulado com justificativa, para restaurar uma versão ativa após revisão explícita.

**Critérios de aceitação**

- A reabertura só é permitida para contexto cuja última versão seja `void`.
- A reabertura exige confirmação, revisão dos seis contadores e motivo não vazio.
- O formulário pode pré-preencher os contadores da última versão válida, mas exige revisão e confirmação.
- A reabertura cria nova versão `active` vinculada à versão `void`.
- A nova versão passa pelas mesmas validações, unicidade e controle de concorrência do lançamento inicial.
- O ponteiro vigente aponta exclusivamente para a nova versão ativa.
- O T0 e o histórico analítico não são recalculados ou movidos pela reabertura.

#### US-11: Consultar cadeia de versões

Como gestor autorizado, quero consultar a cadeia completa de versões, para auditar todas as mutações do contexto operacional.

**Critérios de aceitação**

- O histórico exibe versões `initial`, `correction`, `void` e `reopen` da mais recente para a mais antiga.
- Cada versão exibe os seis contadores, tipo de mutação, status, motivo quando aplicável, autor, timestamps e vínculo anterior.
- Correções exibem os campos alterados e valores anterior e novo quando aplicável.
- Versões anteriores são somente leitura.
- Filtros opcionais e combináveis por competência, tipo e status funcionam dentro do setor e convênio selecionados.
- Gestor de outro hospital não consegue consultar a cadeia mesmo com identificadores válidos.

**Referências:** migration `031_immutable_audit_logs.sql`, `backend/services/audit_logger.py`, `backend/services/authorization_audit.py`.

### Domínio E: Elegibilidade e T0

#### US-12: Acompanhar adesão e fixação do T0

Como gestor autorizado, quero visualizar a população elegível, conclusões integrais, percentual de adesão e T0, para saber quando a comparação antes e depois está habilitada.

**Critérios de aceitação**

- O cálculo considera profissional médico ativo, pertencente ao hospital, com atribuição ativa a equipe ativa vinculada ao setor na data de referência e incluído na campanha obrigatória ativa da trilha.
- Exclusão explícita prevalece sobre inclusão por setor, equipe ou atribuição individual.
- Inclusão explícita permite profissional fora dos escopos organizacionais, desde que ativo e do mesmo hospital.
- Um médico vinculado a mais de uma equipe do mesmo setor é contado uma única vez por `doctor_id`.
- Profissional sem população elegível não entra no denominador.
- Conclusão integral exige todas as lições não excluídas da trilha em `lesson_completions`.
- A adesão é calculada como profissionais com conclusão integral dividido por profissionais elegíveis.
- Antes do primeiro alcance de 70%, o painel exibe `T0 pendente`, o número de elegíveis, conclusões integrais e percentual atual.
- Quando não houver elegíveis, o percentual é `não aplicável` e o estado permanece `T0 pendente`.
- Até o primeiro T0, a reavaliação ocorre de forma síncrona na mesma transação de conclusão, atribuição, escopo ou override efetivo.
- O avaliador T0 síncrono e transacional é chamado por conclusão, atribuição, escopo e override, usando `completed_at` ou o instante efetivo do evento como referência. A unicidade é por hospital, campanha e setor, e qualquer falha na avaliação reverte integralmente o evento de origem.
- O primeiro evento que atingir 70% ou mais grava T0, data e retrato de elegíveis, conclusões e percentual.
- Após gravado, T0 e seu retrato permanecem fixos mesmo com mudanças posteriores na composição ou adesão.
- O job assíncrono não cria, substitui ou recalcula T0.

**Referências:** `backend/services/lesson_learning_service.py`, `backend/services/mandatory_campaign_service.py`, `supabase/migrations/040_mandatory_campaigns.sql`, `043_mandatory_campaign_activation_reconciliation.sql`, `044_mandatory_campaign_overrides_and_due_dates.sql`, `045_lesson_completion_and_next_lesson.sql`.

### Domínio F: Painel e análise

#### US-13: Consultar contadores e taxas derivadas

Como gestor autorizado, quero ver os seis contadores e as taxas derivadas do contexto, para interpretar os resultados agregados do PA com os denominadores visíveis.

**Critérios de aceitação**

- O painel exibe os seis contadores-base por competência e na consolidação.
- A conversão PA para internação é `internações originadas no PA / atendimentos de PA`.
- A glosa de enfermaria é `internações de enfermaria glosadas / solicitações de enfermaria originadas no PA`.
- A reclassificação de UTI para enfermaria é `casos de UTI autorizada como enfermaria / solicitações de UTI originadas no PA`.
- O backend calcula as taxas a partir dos contadores e não aceita percentual pronto no lançamento.
- Quando o denominador é zero, a taxa exibe `não aplicável`, mantém numerador e denominador e não exibe percentual.
- Denominador zero não vira percentual zero nem gera variação.
- Percentuais e pontos percentuais são arredondados para duas casas somente na apresentação.

#### US-14: Comparar períodos antes e depois

Como gestor autorizado, quero comparar competências completas antes e depois do T0, para observar a variação associada ao contexto da trilha.

**Critérios de aceitação**

- A janela de 30 dias usa uma competência completa antes e uma depois.
- A janela de 60 dias usa duas competências completas antes e duas depois.
- A janela de 90 dias usa três competências completas antes e três depois.
- A competência que contém a data do T0 é excluída.
- Mês parcial nunca é rateado.
- A comparação só aparece quando a janela posterior terminou e todas as competências exigidas possuem versão vigente.
- A linha consolidada soma contadores e calcula taxas ponderadas por numeradores e denominadores totais, sem média simples dos meses.
- A diferença dos contadores é absoluta inteira.
- A diferença das taxas é apresentada em pontos percentuais.
- A variação é rotulada como `variação observada` e não afirma causalidade.

#### US-15: Identificar lacunas e estados sem inferência

Como gestor autorizado, quero distinguir dados ausentes, zero informado, T0 pendente e taxa não aplicável, para não interpretar lacunas como resultados.

**Critérios de aceitação**

- Falta de qualquer competência exigida marca a janela como `janela incompleta`.
- O painel lista as competências pendentes.
- Lançamento vigente com contadores zero não é tratado como lacuna.
- Lacuna não é preenchida com zero.
- T0 pendente bloqueia comparação antes e depois, variação, estimativa e classificação.
- Denominador zero bloqueia somente a taxa e sua variação, preservando os demais volumes aplicáveis.
- A interface apresenta os estados por texto, não somente por cor.

#### US-16: Ler tabela e gráficos consistentes

Como gestor autorizado, quero consultar uma tabela precisa e gráficos auxiliares, para combinar leitura numérica e temporal sem duas fontes de cálculo.

**Critérios de aceitação**

- A tabela é a fonte precisa dos valores exibidos.
- A tabela mostra competências mensais, seis contadores, numeradores, denominadores, taxas, diferença absoluta ou pontos percentuais e linha consolidada.
- O gráfico mensal separado de volume usa eixo Y de contagem; cada taxa usa gráfico mensal separado com eixo Y percentual. Todos usam exatamente a mesma resposta calculada da tabela.
- O eixo X representa a competência mensal. T0 é marcado entre as janelas antes e depois.
- Lacunas e denominador zero quebram a série e não são interpolados.
- Janela incompleta e taxa não aplicável substituem o comparativo por estado explícito, sem preencher a série ou a variação.
- Não há semáforo, meta automática, projeção ou classificação bom ou ruim.

### Domínio G: Vigência e ciclo de vida dos contextos

#### US-17: Preservar histórico após desativação

Como gestor autorizado, quero consultar análises e históricos de contextos desativados, para manter rastreabilidade sem permitir novas mutações indevidas.

**Critérios de aceitação**

- Desativação de campanha, setor ou convênio bloqueia novos lançamentos, análises de contexto ativo e mutações.
- Histórico pertinente continua consultável no mesmo hospital.
- Campanhas desativadas aparecem somente quando têm histórico ou T0.
- Setores e convênios inativos aparecem somente quando têm histórico pertinente.
- Campanha `archived` não é reativada no MVP e permanece disponível somente para consulta histórica quando houver histórico pertinente ou T0.
- Reativação de convênio libera operações apenas quando campanha, setor e convênio estiverem ativos no mesmo hospital.
- Reativação de setor só será permitida se o modelo existente já suportar essa transição; caso contrário, o setor permanece somente para consulta histórica.
- Reativação não apaga histórico nem recalcula T0.

## 3. Requisitos funcionais

### RF-A: Acesso e contexto

#### RF-01: Área e rotas dedicadas

O sistema deve disponibilizar `/manager/pa-results`, `/manager/pa-results/entries`, `/manager/pa-results/history` e `/manager/pa-results/insurance-plans`, com navegação local para Painel, Lançamentos, Histórico e Convênios. Relacionado a US-01. Integração: `frontend/app/manager`, `DashboardLayout.tsx`, `Sidebar.tsx`, `backend/main.py`.

#### RF-02: Autorização gerencial

Toda rota do domínio deve usar `require_role("manager")`. Médico, usuário sem sessão ou gestor inválido deve receber resposta de acesso negado. Relacionado a US-01. Integração: `backend/middleware/auth.py`, `ProtectedRoute` e `DashboardLayout`.

#### RF-03: Isolamento por hospital

Toda consulta, mutação, filtro e RPC deve usar o `hospital_id` da sessão, nunca um hospital livremente enviado pelo cliente. O banco deve reforçar o mesmo limite por RLS e validações de tenant. Relacionado a US-02, US-03, US-04, US-11 e US-17. Integração: `backend/core/database.py`, políticas RLS existentes e `get_current_user`.

#### RF-04: Contexto analítico obrigatório

O endpoint do painel deve exigir campanha, setor, convênio e janela válidos. Em contexto ativo, os elementos devem estar ativos. Em consulta histórica, entidade inativa só pode ser aceita quando houver versão `active` ou T0 persistido e o resultado for somente leitura. Sem os três identificadores principais, deve retornar estado neutro sem métricas e sem cálculo. Relacionado a US-02. Integração: novos contratos em `backend/models`, novo service e cliente dedicado em `frontend/lib/api`.

#### RF-05: Persistência em query string

Painel deve persistir campanha, setor, convênio e janela na query string; Histórico deve persistir setor, convênio, competência, tipo de mutação e status. Relacionado a US-02 e US-03. Integração: `frontend/lib/api/query.ts` e páginas App Router.

#### RF-06: Seleção de campanhas

O seletor analítico deve listar campanhas ativas elegíveis, vinculadas a trilha e do hospital atual. Campanha inativa só pode aparecer se tiver histórico ou T0 e deve ser somente leitura. A campanha não pode ser inferida automaticamente. Relacionado a US-02 e US-17. Integração: `/api/manager/mandatory-campaigns`, `MandatoryCampaignService` e `models/mandatory_campaigns.py`.

#### RF-07: Seleção de setor

Para o painel em contexto ativo, o setor deve estar ativo e pertencer ao hospital. Ele deve estar no escopo da campanha ou possuir ao menos um médico explicitamente incluído, ativo e com atribuição ativa a equipe ativa daquele setor, mesmo fora do escopo organizacional. Exclusão explícita prevalece. Em consulta histórica, setor inativo só pode ser aceito quando houver histórico pertinente ou T0, em modo somente leitura. Para lançamento, deve estar ativo e pertencer ao hospital, sem exigir campanha. Relacionado a US-02 e US-06. Integração: `hospital_sectors`, `hospital_teams`, `doctor_team_assignments` e `TeamService`.

#### RF-08: Convênio único

O painel em contexto ativo e o lançamento devem aceitar exatamente um convênio ativo por vez. Consulta histórica pode selecionar um único convênio inativo quando houver histórico pertinente, sempre em modo somente leitura. O contrato não deve aceitar seleção múltipla ou consolidado de todos os convênios. Relacionado a US-02 e US-06.

### RF-B: Cadastro de convênios

#### RF-09: Cadastro normalizado

O sistema deve criar convênio com nome de exibição preservado, nome normalizado sem espaços periféricos e comparação sem distinção de maiúsculas e minúsculas. A combinação hospital e nome normalizado deve ser única. Relacionado a US-04.

#### RF-10: Estado inicial ativo

Convênio recém-criado deve iniciar `ativo` e estar imediatamente disponível no mesmo hospital. Relacionado a US-04.

#### RF-11: Ativação e desativação

O sistema deve permitir alteração de status somente por gestor do mesmo hospital. Desativação e reativação exigem justificativa não vazia, confirmação explícita e auditoria. Relacionado a US-05 e US-17.

#### RF-12: Bloqueio de convênio inativo

Convênio inativo não pode receber lançamento inicial, correção, anulação ou reabertura, nem ser usado para nova análise ativa. Seu histórico pertinente deve continuar consultável. Relacionado a US-05 e US-17.

#### RF-13: Auditoria de convênio

Criação, desativação e reativação devem registrar ator, hospital, recurso, timestamp, valores anterior e novo e justificativa quando aplicável na auditoria imutável. Relacionado a US-04 e US-05. Integração: `AuditLogger` e `audit_logs_immutable`.

### RF-C: Lançamentos e competência

#### RF-14: Identidade do lançamento

O contexto operacional deve ser único por hospital, setor, competência mensal e convênio. `campaign_id` não deve fazer parte da tabela ou contrato de lançamento. Relacionado a US-06 e US-16.

#### RF-15: Seis contadores obrigatórios

O contrato deve exigir seis inteiros: atendimentos de PA, internações originadas no PA, solicitações de enfermaria originadas no PA, internações de enfermaria glosadas, solicitações de UTI originadas no PA e UTI autorizada como enfermaria. Relacionado a US-06 e US-13.

#### RF-16: Não negativos e zero explícito

Cada contador deve ser obrigatório e maior ou igual a zero. Ausência de campo deve ser diferente de zero e invalidar a operação. Relacionado a US-06 e US-07.

#### RF-17: Relações entre contadores

O sistema deve rejeitar `internacoes_origem_pa > atendimentos_pa`, `internacoes_enfermaria_glosadas > solicitacoes_enfermaria_origem_pa` e `uti_autorizada_como_enfermaria > solicitacoes_uti_origem_pa`. Relacionado a US-07.

#### RF-18: Competência mensal

A competência deve ser representada por ano e mês e persistida como o primeiro dia do mês. Não deve haver dia ou intervalo customizado no contrato. Relacionado a US-06 e US-14.

#### RF-19: Competência futura

O backend deve aceitar somente competência atual ou passada conforme `hospitals.timezone` e rejeitar competência futura. O navegador não define a competência atual. Relacionado a US-06 e US-14. Integração: migration `046_hospital_timezone.sql`.

#### RF-20: Escopo agregado e privacidade

O lançamento e a resposta analítica não devem aceitar ou retornar paciente, prontuário, CPF, diagnóstico, identificador clínico, fonte ou observação. Equipe pode compor elegibilidade, mas não é dimensão operacional. Relacionado a US-06, US-12 e US-13.

#### RF-21: Falha sem efeito parcial

Qualquer falha de validação de escopo, competência, contadores, unicidade ou status deve impedir criação ou alteração de versão. Relacionado a US-06 e US-07.

### RF-D: Versionamento e auditoria

#### RF-22: Versão inicial

O primeiro lançamento deve criar versão `initial`, com `previous_version_id` nulo, status `active`, seis contadores, autor e timestamps. Relacionado a US-06.

#### RF-23: Correção append-only

Correção deve criar nova versão `correction` ativa, vinculada à versão imediatamente anterior, sem alterar a versão anterior. Relacionado a US-08.

#### RF-24: Anulação append-only

Anulação deve criar nova versão `void`, repetir os seis contadores, exigir motivo e remover a referência vigente sem exclusão física. Relacionado a US-09.

#### RF-25: Reabertura append-only

Reabertura deve ser a única mutação permitida após `void`, criar nova versão `reopen` ativa vinculada à anulação e manter a cadeia linear. Relacionado a US-10.

#### RF-26: Transições válidas

As únicas transições devem ser `active -> correction`, `active -> void` e `void -> reopen`. Correção de anulado e qualquer mutação após `void` sem reabertura devem retornar conflito. Relacionado a US-08, US-09 e US-10.

#### RF-27: Motivo obrigatório

Correção, anulação e reabertura devem rejeitar motivo ausente, vazio ou composto somente por espaços. O motivo deve estar na versão e na auditoria. Relacionado a US-08, US-09, US-10 e US-11.

#### RF-28: Ponteiro vigente único

Cada combinação hospital, setor, competência e convênio deve possuir no máximo uma versão vigente. Após `void`, o ponteiro deve ser nulo; após `reopen`, deve apontar apenas para a nova versão ativa. Relacionado a US-06, US-08, US-09 e US-10.

#### RF-29: Concorrência transacional

Criação e mutações devem usar RPC transacional, unicidade e lock ou concorrência otimista para evitar bifurcação da cadeia. Conflito de concorrência ou tentativa de mutação sobre versão não vigente deve retornar HTTP 409. Não haverá `Idempotency-Key` nem garantia de replay no MVP. Relacionado a US-08, US-09 e US-10. Integração: RPCs e constraints do domínio.

#### RF-30: Histórico filtrável

O endpoint de histórico deve retornar cadeia linear com ordenação, filtros combináveis, status `active` ou `void`, tipo de mutação e competência. Versões anteriores devem ser somente leitura. Relacionado a US-03 e US-11.

#### RF-31: Auditoria de mutações

Lançamento inicial, correção, anulação e reabertura devem gerar auditoria HMAC assinada com autor, hospital, recurso, valores anterior e novo, timestamps, motivo e IP quando disponível. Relacionado a US-08, US-09, US-10 e US-11. Integração: `backend/services/audit_logger.py`, migration `031_immutable_audit_logs.sql`.

### RF-E: Elegibilidade e T0

#### RF-32: População elegível

O denominador deve incluir apenas médico ativo, do hospital atual, com atribuição ativa a equipe ativa ligada ao setor na data de referência e pertencente à campanha obrigatória ativa. Exclusão explícita prevalece sobre outras fontes de inclusão. Relacionado a US-12. Integração: `profiles`, `doctor_team_assignments`, `hospital_teams`, `hospital_sectors` e tabelas de campanha.

#### RF-33: Deduplicação

Profissional com mais de uma equipe no mesmo setor deve contar uma vez por `doctor_id`. Não deve ser criado vínculo direto médico-setor para obter essa deduplicação. Relacionado a US-12.

#### RF-34: Conclusão integral

Profissional só entra no numerador quando possui conclusão para todas as lições não excluídas da trilha selecionada em `lesson_completions`. Relacionado a US-12. Integração: `complete_lesson_atomic` na migration `045_lesson_completion_and_next_lesson.sql`.

#### RF-35: Percentual de adesão

O percentual deve ser `conclusões integrais / profissionais elegíveis * 100`, preservando precisão no backend. Não deve usar proporção de aulas, média simples ou a taxa do cockpit atual. Relacionado a US-12. Integração: `manager_cockpit_service.py` é somente referência parcial.

#### RF-36: Reavaliação síncrona

Até o primeiro T0, um avaliador síncrono e transacional deve ser chamado pelos eventos efetivos de conclusão, atribuição, alteração de escopo e override, usando `completed_at` ou o instante efetivo do evento como referência. A unicidade deve ser por hospital, campanha e setor. Qualquer falha na avaliação deve reverter integralmente o evento de origem. Job assíncrono não pode criar ou recalcular T0. Relacionado a US-12. Integração: migrations `043` e `044` e RPC transacional de conclusão.

#### RF-37: Primeiro marco de 70%

Quando a proporção alcançar 70% ou mais pela primeira vez, o banco deve gravar T0 com unicidade por hospital, campanha e setor, usando lock ou controle equivalente. Relacionado a US-12.

#### RF-38: T0 fixo e retrato

Após a gravação, a data e o retrato de elegíveis, conclusões e percentual que formou o marco não podem ser recalculados ou substituídos. Relacionado a US-12.

#### RF-39: Estado T0 pendente

Antes do marco, ou quando não houver profissionais elegíveis, o contrato deve retornar `T0 pendente`, permitir visualização de dados mensais disponíveis e bloquear comparação, variação, estimativa e classificação. Relacionado a US-12 e US-15.

### RF-F: Cálculos analíticos

#### RF-40: Contadores-base

O painel deve exibir por competência e por período consolidado os seis contadores da versão vigente. Relacionado a US-13 e US-16.

#### RF-41: Taxas derivadas

O backend deve calcular conversão PA, glosa de enfermaria e reclassificação de UTI diretamente dos contadores armazenados, preservando numerador e denominador. Relacionado a US-13.

#### RF-42: Denominador zero

Denominador zero deve retornar estado `não aplicável`, sem percentual numérico e sem variação para aquela taxa, mantendo volumes absolutos e as demais métricas aplicáveis. Relacionado a US-13 e US-15.

#### RF-43: Janelas suportadas

O backend deve aceitar somente 30, 60 ou 90 dias, com 90 dias como padrão. As janelas devem usar respectivamente uma, duas ou três competências completas antes e depois do T0. Relacionado a US-02 e US-14.

#### RF-44: Exclusão da competência do T0

A competência mensal que contém a data do T0 deve ser excluída da análise antes e depois. Relacionado a US-14.

#### RF-45: Janela posterior encerrada

Comparação só deve ser habilitada quando a janela posterior estiver encerrada e todas as competências exigidas tiverem versão vigente. Relacionado a US-14 e US-15.

#### RF-46: Lacunas explícitas

O resultado deve listar competências pendentes e retornar `janela incompleta` sem preencher ausência com zero. Uma competência com seis contadores iguais a zero é dado disponível. Relacionado a US-15.

#### RF-47: Consolidação ponderada

A linha consolidada deve somar os seis contadores e calcular cada taxa usando numeradores e denominadores totais. É proibida a média simples das taxas mensais. Relacionado a US-14 e US-16.

#### RF-48: Variação observada

Quando a taxa for aplicável nos dois períodos, a variação deve ser depois menos antes em pontos percentuais. Se qualquer período for `não aplicável`, a variação deve ficar indisponível. Relacionado a US-14.

#### RF-49: Apresentação não causal

API, modelos de apresentação e textos do frontend devem usar `variação observada` e `associação observada`, sem afirmar que a trilha causou o resultado. Relacionado a US-14 e US-16.

#### RF-50: Fonte única de visualização

Tabela e gráficos devem consumir a mesma resposta calculada, as mesmas versões vigentes e o mesmo contexto. O gráfico mensal de volume deve usar eixo Y de contagem, cada taxa deve ter gráfico mensal separado com eixo Y percentual e o eixo X deve representar competência. T0 deve ser marcado entre as janelas antes e depois. Lacunas e denominador zero devem quebrar as séries sem interpolação; janela incompleta e taxa não aplicável devem substituir o comparativo por estado explícito. Gráficos não podem recalcular métricas. Relacionado a US-16.

#### RF-51: Precisão e arredondamento

O backend deve preservar precisão de cálculo; a apresentação deve exibir percentuais e pontos percentuais com duas casas, contadores inteiros e diferenças absolutas inteiras. Relacionado a US-13, US-14 e US-16.

### RF-G: Frontend e integração

#### RF-52: Cliente de API do domínio

O frontend deve ter cliente próprio de Resultados do PA, separado de `indicatorApi`, seguindo `fetchApi`, adaptação de contratos snake case e padrões de `managerApi` e `mandatoryCampaignsApi`. Relacionado a US-01, US-02 e US-03.

#### RF-53: Chaves de cache por contexto

Chaves de painel devem incluir campanha, setor, convênio e janela. Chaves de histórico devem incluir setor, convênio e filtros. Lançamento, correção, anulação, reabertura e alteração de convênio devem invalidar apenas dados afetados ou os prefixos correspondentes. Relacionado a US-03, US-08, US-09, US-10 e US-15. Integração: `frontend/lib/cache.ts`, SWR e `useManagerData.ts`.

#### RF-54: Estados frontend explícitos

O frontend deve distinguir carregamento, erro, estado vazio, dados disponíveis, T0 pendente, janela incompleta, não aplicável, variação indisponível, contexto inativo e acesso negado. Relacionado a US-02, US-12, US-13 e US-15.

#### RF-55: Confirmações de mutação

Criação, correção, anulação, reabertura, desativação e reativação devem apresentar revisão dos dados e confirmação explícita; justificativa deve ser obrigatória onde definido. Relacionado a US-04, US-05, US-08, US-09 e US-10.

## 4. Requisitos não funcionais

### RNF-A: Segurança e privacidade

#### RNF-01: Dupla camada de autorização

O acesso deve ser bloqueado no backend por sessão e papel e no banco por RLS. Esconder item de navegação não é controle de acesso suficiente. Validação mínima: testes com gestor do tenant, médico, usuário sem sessão e identificador de outro hospital.

#### RNF-02: Isolamento multi-tenant verificável

Nenhuma consulta ou mutação pode retornar ou alterar registro de outro `hospital_id`. Os testes devem cobrir identificadores cross-tenant em payload, query string e path.

#### RNF-03: Privilégio mínimo

`SUPABASE_SERVICE_ROLE_KEY` e `get_admin_db` não podem ser expostos em rotas públicas, contratos frontend ou logs. RPCs confiáveis devem validar ator, hospital e papel no próprio banco, seguindo o padrão das migrations de campanhas e conclusões.

#### RNF-04: Privacidade por agregação

O schema, os payloads e as respostas devem conter somente seis contadores e dimensões permitidas. Não podem armazenar ou expor identificador de paciente, prontuário, CPF, diagnóstico ou dado clínico individual.

#### RNF-05: Auditoria verificável

Cada mutação relevante deve gerar evento HMAC assinado e imutável com ator, hospital, recurso, timestamp, valores anterior e novo, motivo quando aplicável e IP quando disponível. Exclusão física de logs deve permanecer bloqueada pelo mecanismo de auditoria existente.

### RNF-B: Integridade e confiabilidade

#### RNF-06: Atomicidade de mutações

Versão, ponteiro vigente, vínculo anterior e auditoria devem ser persistidos na mesma transação. Falha parcial não pode deixar versão ativa sem cadeia ou auditoria correspondente.

#### RNF-07: Histórico append-only

Versões anteriores e versões `void` não devem ser editadas ou excluídas por operações do produto. Toda alteração deve gerar nova versão.

#### RNF-08: Regras reforçadas no banco

Tenant, unicidade, status, inteiros não negativos, relações dos contadores, transições de versão e primeiro T0 devem ser verificados no backend e reforçados em migration, constraint, trigger ou RPC quando aplicável.

#### RNF-09: Concorrência e conflitos

Criação e mutações devem usar unicidade, RPC transacional e lock ou concorrência otimista para impedir bifurcação da cadeia. Conflito de concorrência ou tentativa de mutação sobre versão não vigente deve retornar HTTP 409. Não haverá `Idempotency-Key` nem replay no MVP.

#### RNF-10: Estados sem inferência

O sistema deve preservar diferenças entre zero informado, denominador zero, competência ausente, T0 pendente e janela incompleta. Nenhum desses estados pode ser convertido implicitamente em percentual ou comparação disponível.

### RNF-C: Performance e operação

#### RNF-11: Cálculo autoritativo no backend

Validação de escopo, elegibilidade, T0, seleção de versão, janelas, taxas e variações deve ocorrer no backend ou em RPC controlada. O frontend não deve reconstruir regra crítica a partir de contadores brutos.

#### RNF-12: Consultas compatíveis com o cliente atual

As consultas normais do painel, histórico e mutações devem usar o tratamento de erros existente e não deixar estado parcial em caso de falha. Os testes devem cobrir isolamento entre hospitais, autorização e os fluxos críticos de lançamento, correção, anulação, reabertura, convênio e T0.

#### RNF-13: Índices para dimensões críticas

As migrations devem prever índices para `hospital_id`, setor, convênio, competência, status e ponteiro de versão, além das chaves de consulta de T0. O plano de consulta deve evitar varredura completa do histórico para uma cadeia individual.

#### RNF-14: Cache com invalidação

Painel e histórico devem usar SWR ou cache compatível com os padrões existentes, com chaves completas por contexto e invalidação após toda mutação que afete a resposta.

#### RNF-15: Observabilidade sem dados sensíveis

Falhas devem usar o tratamento centralizado do backend e logs estruturados, registrando tipo de erro, endpoint e contexto técnico mínimo, sem tokens, secrets, emails completos, pacientes ou valores sensíveis desnecessários.

### RNF-D: Usabilidade e clareza analítica

#### RNF-16: Contexto sempre visível

O painel deve manter visíveis campanha, setor, convênio, janela, status do T0 e completude das competências usadas. A URL deve ser suficiente para reproduzir a consulta.

#### RNF-17: Estados não dependentes de cor

T0 pendente, janela incompleta, não aplicável, variação indisponível, contexto inativo e acesso negado devem possuir texto explícito e estado semântico acessível.

#### RNF-18: Tabela como fonte precisa

Contadores, numeradores, denominadores, percentuais e pontos percentuais devem estar disponíveis em tabela com duas casas nos valores percentuais. Gráfico é auxiliar e não substitui o valor tabular.

#### RNF-19: Linguagem não causal

Títulos, rótulos, legendas, tooltips, mensagens e contratos apresentados ao usuário devem comunicar associação ou variação observada. Não devem afirmar impacto causal, melhoria, piora ou classificação bom ou ruim.

## 5. Matriz de rastreabilidade

- **Acesso e contexto:** US-01 a US-03. Requisitos RF-01 a RF-08, RNF-01 a RNF-03, RNF-16 e RNF-17. Código: `DashboardLayout.tsx`, `Sidebar.tsx`, `main.py`, `middleware/auth.py`, `api/query.ts`.
- **Convênios:** US-04 e US-05. Requisitos RF-09 a RF-13, RF-55, RNF-05 e RNF-07. Código: `manager.py`, `team_service.py`, `audit_logger.py`, migration `031`.
- **Lançamentos:** US-06 e US-07. Requisitos RF-14 a RF-21, RNF-04, RNF-08 e RNF-10. Código: `models/indicators.py` como contraste, `models/teams.py`, migration `046`.
- **Versionamento:** US-08 a US-11 e US-17. Requisitos RF-22 a RF-31, RF-53 a RF-55, RNF-05 a RNF-09. Código: `mandatory_campaign_service.py`, migration `031`.
- **Elegibilidade e T0:** US-12. Requisitos RF-32 a RF-39, RNF-06, RNF-08 e RNF-11. Código: `lesson_learning_service.py`, `mandatory_campaign_service.py`, migrations `040`, `043`, `044`, `045`.
- **Painel e cálculos:** US-13 a US-16. Requisitos RF-40 a RF-55, RNF-10 a RNF-19. Código: `manager_cockpit_service.py` como referência parcial, `cockpitApi`, cache e SWR.

## 6. Regras de implementação que não devem ser alteradas

- Não reutilizar `indicators` como substituto do novo domínio versionado.
- Não usar a taxa atual do cockpit como T0.
- Não armazenar `campaign_id` no lançamento operacional.
- Não aceitar convênio em texto livre, seleção múltipla ou agregado de todos os convênios.
- Não aceitar competência futura, mês parcial ou rateio de competência.
- Não transformar denominador zero ou lacuna em zero percentual.
- Não criar resultado operacional por equipe.
- Não exibir paciente ou identificador individual.
- Não alterar T0 após o primeiro marco nem recalcular seu retrato histórico.
- Não permitir correção após `void` sem `reopen` explícito.
- Não apagar versões históricas ou logs de auditoria.
- Não apresentar projeção, meta, semáforo, classificação bom ou ruim ou causalidade.

## 7. Fora do MVP

- Importação de arquivos.
- Integrações com sistemas externos.
- Receita, margem, custo por paciente ou outro cálculo financeiro.
- Avaliação clínica individual.
- Dados de pacientes, prontuários e identificadores individuais.
- Resultado operacional por equipe.
- Comparação entre múltiplas campanhas.
- Seleção múltipla de convênios ou visão consolidada de todos os convênios.
- Granularidade diária ou intervalo customizado.
- Projeções antes do T0 ou uso de competências futuras.
- Metas automáticas, semáforos e classificação de resultado.
