# User Stories e Requisitos - Oslo v2.0

Fonte: `discovery20260703_123420.md`  
Data de geração: 2026-07-03

## User Stories

### Painel executivo e fila de prioridades

#### US-01 - Visualizar prioridades gerenciais
Como gestor/admin hospitalar, quero abrir um painel executivo com uma fila de prioridades educacionais, para saber onde agir primeiro.

Padrão de interface: dashboard com fila/lista priorizada.

Critérios de aceite:
- Ao acessar o painel, o gestor/admin visualiza uma lista de prioridades ordenada por severidade ou urgência.
- Cada item da fila exibe pelo menos tipo do problema, equipe ou profissional relacionado, severidade, status e ação recomendada ou pendente.
- A fila contempla riscos citados no discovery: equipes em risco, médicos inativos ou atrasados, trilhas críticas, baixo engajamento, dúvidas recorrentes, SLA estourado e lacunas de conhecimento.
- O painel não exibe dados de hospitais diferentes do `hospital_id` do usuário autenticado.
- Quando não houver prioridades, a tela exibe estado vazio com indicação de que não há ações pendentes no momento.

#### US-02 - Filtrar prioridades por contexto
Como gestor/admin hospitalar, quero filtrar a fila de prioridades por equipe, tipo de risco, severidade e status, para focar no recorte de gestão necessário.

Padrão de interface: dashboard com filtros e lista.

Critérios de aceite:
- O gestor/admin consegue aplicar filtros de equipe, tipo de risco, severidade e status.
- A lista atualiza os resultados conforme os filtros aplicados.
- O sistema permite limpar filtros e retornar à visão consolidada.
- Quando um filtro não retorna resultados, a tela exibe estado vazio específico para o filtro aplicado.
- Os filtros não permitem consultar dados fora do hospital do usuário autenticado.

#### US-03 - Abrir detalhe de uma prioridade
Como gestor/admin hospitalar, quero abrir o detalhe de uma prioridade, para entender evidências, impacto e próximos passos antes de agir.

Padrão de interface: tela ou painel de detalhe.

Critérios de aceite:
- Cada item da fila permite abrir uma visão de detalhe.
- O detalhe apresenta evidências relacionadas ao problema, como atrasos, inatividade, baixa adesão, dúvidas, erros recorrentes ou desempenho.
- O detalhe identifica a equipe, profissional, trilha ou dúvida relacionada quando aplicável.
- O detalhe mostra status atual e histórico mínimo de atualização ou acompanhamento quando existir.
- O sistema restringe o detalhe ao `hospital_id` do usuário autenticado.

### Risco educacional por equipe e profissional

#### US-04 - Ver risco educacional por equipe
Como gestor/admin hospitalar, quero visualizar risco educacional por equipe, para identificar grupos que precisam de intervenção educacional.

Padrão de interface: dashboard e lista comparativa de equipes.

Critérios de aceite:
- A tela apresenta equipes do hospital com indicador de risco educacional.
- O indicador considera dados internos disponíveis relacionados a adesão, atrasos, desempenho, dúvidas ou lacunas de conhecimento.
- O gestor/admin consegue ordenar equipes por maior risco.
- Cada equipe listada permite acessar um dossiê gerencial.
- Equipes de outros hospitais não aparecem na listagem.

#### US-05 - Ver risco educacional por médico
Como gestor/admin hospitalar, quero visualizar risco educacional por médico, para identificar profissionais atrasados, inativos ou com lacunas relevantes.

Padrão de interface: lista de profissionais com filtros e detalhe.

Critérios de aceite:
- A tela lista médicos vinculados ao hospital do usuário autenticado.
- Para cada médico, o sistema apresenta status educacional, como atraso, inatividade, conclusão, desempenho ou pendências disponíveis.
- O gestor/admin consegue filtrar médicos por equipe e status.
- Cada médico permite acesso a uma visão de detalhe educacional.
- O sistema não exibe dados de médicos de outro hospital.

#### US-06 - Comparar equipes por indicadores educacionais
Como gestor/admin hospitalar, quero comparar equipes por indicadores educacionais, para priorizar intervenções entre áreas.

Padrão de interface: dashboard comparativo.

Critérios de aceite:
- A tela apresenta comparação entre equipes usando indicadores internos disponíveis.
- A comparação permite identificar equipes com maior atraso, menor engajamento ou maior recorrência de dúvidas.
- O gestor/admin consegue ordenar a comparação por pelo menos um indicador.
- Indicadores sem dados suficientes são exibidos como indisponíveis, sem criar conclusões automáticas.
- A comparação respeita isolamento por `hospital_id`.

### Intervenções educacionais

#### US-07 - Criar intervenção a partir de uma prioridade
Como gestor/admin hospitalar, quero criar uma intervenção educacional a partir de uma prioridade, para transformar risco identificado em ação acompanhável.

Padrão de interface: formulário vinculado ao detalhe da prioridade.

Critérios de aceite:
- O detalhe de prioridade oferece ação para criar intervenção quando o usuário tem permissão.
- O formulário registra objetivo, público-alvo, vínculo com equipe/profissional/trilha quando aplicável e status inicial.
- A intervenção criada permanece vinculada à prioridade de origem.
- O sistema valida campos obrigatórios antes de salvar.
- A criação da intervenção respeita roles no backend e `hospital_id`.

#### US-08 - Acompanhar evolução de uma intervenção
Como gestor/admin hospitalar, quero acompanhar conclusão, desempenho e atrasos depois de uma intervenção, para avaliar se a ação melhorou o cenário educacional.

Padrão de interface: detalhe de intervenção com indicadores antes/depois.

Critérios de aceite:
- A intervenção possui tela de detalhe com status, público-alvo e indicadores disponíveis.
- O sistema apresenta dados de conclusão, desempenho pré/pós, atrasos ou perguntas com maior erro quando existirem.
- A tela diferencia dados inexistentes de desempenho neutro ou positivo.
- O gestor/admin consegue identificar se a intervenção está pendente, em andamento ou concluída.
- A visão não acessa dados fora do hospital do usuário autenticado.

#### US-09 - Ajustar intervenção existente
Como gestor/admin hospitalar, quero ajustar uma intervenção educacional existente, para corrigir rota quando os indicadores mostrarem baixa adesão ou lacunas persistentes.

Padrão de interface: formulário de edição.

Critérios de aceite:
- Usuários autorizados conseguem editar dados permitidos de uma intervenção.
- O sistema mantém vínculo da intervenção com equipe, profissional, trilha ou prioridade quando aplicável.
- Alterações críticas registram data de atualização.
- O sistema valida permissões no backend antes de aplicar a edição.
- Usuários sem permissão não conseguem editar intervenções.

### Trilhas, aulas, avaliações e conteúdos

#### US-10 - Gerenciar trilhas educacionais
Como gestor/admin hospitalar, quero criar e ajustar trilhas educacionais, para direcionar conteúdo conforme riscos e necessidades identificadas.

Padrão de interface: lista de trilhas e formulário de criação/edição.

Critérios de aceite:
- O gestor/admin autorizado consegue listar trilhas do hospital.
- O gestor/admin autorizado consegue criar ou editar trilhas com informações obrigatórias.
- Trilhas podem ser relacionadas a equipes, médicos ou intervenções quando aplicável.
- A lista apresenta status ou dados de acompanhamento disponíveis.
- O sistema impede acesso a trilhas de outro hospital.

#### US-11 - Gerenciar aulas e conteúdos de reforço
Como gestor/admin hospitalar, quero criar ou ajustar aulas e conteúdos de reforço, para responder a lacunas de conhecimento detectadas.

Padrão de interface: lista de conteúdos e formulário.

Critérios de aceite:
- O gestor/admin autorizado consegue criar ou editar aulas e conteúdos vinculados a trilhas.
- O sistema valida campos obrigatórios antes de salvar.
- Conteúdos podem ser associados a uma intervenção quando aplicável.
- A tela apresenta estados de loading, erro e vazio.
- A operação respeita roles e `hospital_id` no backend.

#### US-12 - Acompanhar avaliações e perguntas com maior erro
Como gestor/admin hospitalar, quero ver desempenho em avaliações e perguntas com maior erro, para identificar temas que exigem reforço.

Padrão de interface: dashboard ou detalhe de avaliação.

Critérios de aceite:
- A tela apresenta resultados de avaliações disponíveis por trilha, equipe ou profissional quando houver dados.
- O sistema destaca perguntas ou temas com maior erro quando esses dados existirem.
- O gestor/admin consegue acessar dados agregados sem expor hospitais diferentes.
- Quando não houver avaliação vinculada, a tela exibe estado vazio específico.
- Os dados apresentados são verificáveis a partir dos registros internos.

### Equipe hospitalar e dossiê gerencial

#### US-13 - Registrar vínculo médico-equipe
Como gestor/admin hospitalar, quero registrar qual médico pertence a qual equipe, para calcular e visualizar risco educacional por equipe.

Padrão de interface: formulário e lista de vínculos.

Critérios de aceite:
- O gestor/admin autorizado consegue vincular médico a equipe dentro do mesmo hospital.
- O sistema impede vínculo entre médico e equipe de hospitais diferentes.
- A lista de equipe exibe médicos vinculados.
- O vínculo pode ser atualizado por usuário autorizado.
- A ausência de vínculo é exibida como pendência ou informação faltante quando impactar análises.

#### US-14 - Consultar dossiê gerencial da equipe
Como gestor/admin hospitalar, quero consultar um dossiê gerencial por equipe, para reunir risco, médicos, trilhas, dúvidas e ações educacionais em uma única visão.

Padrão de interface: tela de detalhe de equipe.

Critérios de aceite:
- O dossiê apresenta médicos vinculados à equipe.
- O dossiê apresenta indicadores educacionais disponíveis da equipe.
- O dossiê mostra trilhas, dúvidas, intervenções ou pendências relacionadas quando existirem.
- Dados ausentes são identificados como indisponíveis, sem inferências não suportadas.
- O acesso é restrito ao hospital do usuário autenticado.

#### US-15 - Consultar detalhe educacional do médico
Como gestor/admin hospitalar, quero consultar o detalhe educacional de um médico, para entender pendências, trilhas, desempenho e vínculo com equipe.

Padrão de interface: tela de detalhe de médico.

Critérios de aceite:
- A tela mostra equipe vinculada ao médico quando existir.
- A tela mostra trilhas, conclusões, atrasos, desempenho ou pendências disponíveis.
- O gestor/admin consegue voltar da visão do médico para o dossiê da equipe quando aplicável.
- O sistema protege dados de médicos por `hospital_id`.
- O detalhe diferencia ausência de dados de situação regular.

### Dúvidas, SLA e padrões recorrentes

#### US-16 - Gerenciar dúvidas com SLA e criticidade
Como gestor/admin hospitalar, quero acompanhar dúvidas por SLA, criticidade e recorrência, para agir sobre temas que estão gerando risco educacional.

Padrão de interface: lista de dúvidas com filtros.

Critérios de aceite:
- A tela lista dúvidas do hospital com status, criticidade e informação de SLA quando disponíveis.
- O gestor/admin consegue filtrar dúvidas por status, criticidade, equipe ou recorrência.
- Dúvidas com SLA estourado aparecem sinalizadas na lista.
- Cada dúvida permite abrir detalhe.
- A listagem respeita `hospital_id`.

#### US-17 - Identificar temas recorrentes em dúvidas
Como gestor/admin hospitalar, quero identificar temas recorrentes em dúvidas, para planejar reforço educacional.

Padrão de interface: dashboard ou seção agregada na área de dúvidas.

Critérios de aceite:
- O sistema apresenta agrupamentos ou padrões de dúvidas recorrentes quando houver dados suficientes.
- Cada tema recorrente indica quantidade de ocorrências ou evidência equivalente.
- O gestor/admin consegue navegar do tema para as dúvidas relacionadas.
- Quando não houver recorrência detectável, o sistema exibe estado vazio.
- A identificação não usa dados de outros hospitais.

### Escala e contexto operacional

#### US-18 - Visualizar contexto de escala associado à equipe
Como gestor/admin hospitalar, quero visualizar contexto de escala ou plantões associado às equipes, para entender como risco educacional se relaciona à operação.

Padrão de interface: calendário, lista ou seção contextual no dossiê da equipe.

Critérios de aceite:
- A tela apresenta informações internas disponíveis de escala ou plantões relacionadas à equipe.
- O contexto de escala aparece como apoio à análise educacional, sem substituir sistemas externos de escala.
- O sistema não exige integração externa hospitalar para essa visualização.
- Quando não houver dados de escala, a tela exibe estado vazio.
- O acesso respeita `hospital_id`.

### Relatórios e exportações

#### US-19 - Exportar dados operacionais
Como gestor/admin hospitalar, quero exportar dados operacionais em CSV ou XLSX, para compartilhar análises e justificar decisões.

Padrão de interface: ação de exportação em listas ou dashboards.

Critérios de aceite:
- O gestor/admin autorizado consegue exportar dados disponíveis em CSV ou XLSX.
- A exportação respeita os filtros aplicados quando houver filtros na tela.
- O arquivo exportado contém apenas dados do hospital do usuário autenticado.
- O sistema não oferece PDF como prioridade do MVP.
- A exportação falha com mensagem de erro quando o usuário não tem permissão.

### IA gerencial revisável

#### US-20 - Resumir dúvidas com IA para gestor/admin
Como gestor/admin hospitalar, quero receber resumo revisável de dúvidas, para entender rapidamente padrões e temas recorrentes.

Padrão de interface: painel de resumo revisável na área de dúvidas.

Critérios de aceite:
- A IA só fica disponível para gestor/admin autorizado.
- O resumo é gerado a partir de dúvidas do hospital do usuário autenticado.
- A tela identifica a saída como sugestão ou apoio revisável.
- O sistema não disponibiliza esse recurso para médico/aluno em simulações, decisões clínicas ou condutas.
- O usuário consegue consultar as dúvidas de origem ou evidências relacionadas quando disponíveis.

#### US-21 - Sugerir conteúdo, trilha ou intervenção com IA
Como gestor/admin hospitalar, quero receber sugestões revisáveis de conteúdo, trilha ou intervenção, para acelerar o planejamento educacional sem automatizar a decisão.

Padrão de interface: painel de sugestões revisáveis com ação de aceitar/editar.

Critérios de aceite:
- A sugestão é apresentada como rascunho revisável, não como ação automática obrigatória.
- O gestor/admin precisa revisar antes de criar ou alterar conteúdo, trilha ou intervenção.
- A sugestão usa apenas dados autorizados do hospital do usuário.
- O recurso não orienta médico em conduta, simulação ou decisão clínica.
- Quando a IA não estiver disponível, a tela informa indisponibilidade sem bloquear fluxos manuais.

### Administração, permissões e planos

#### US-22 - Gerenciar usuários, equipes e permissões
Como administrador interno, quero configurar usuários, equipes e permissões, para controlar quem pode acessar e alterar dados de cada hospital.

Padrão de interface: área administrativa com listas e formulários.

Critérios de aceite:
- Administradores autorizados conseguem listar e gerenciar usuários do hospital.
- Administradores autorizados conseguem gerenciar equipes do hospital.
- Permissões controlam acesso a criação, edição, exportação e IA gerencial quando aplicável.
- Validações críticas de permissão ocorrem no backend.
- O sistema impede visualização ou alteração de dados de outros hospitais.

#### US-23 - Controlar funcionalidades por plano
Como administrador interno, quero controlar recursos disponíveis por plano, para refletir a oferta Essencial, Profissional e Enterprise.

Padrão de interface: configuração administrativa.

Critérios de aceite:
- O sistema diferencia recursos associados aos planos Essencial, Profissional e Enterprise conforme discovery.
- Funcionalidades de IA gerencial ficam restritas aos planos aplicáveis ou add-on configurado.
- O bloqueio de recurso não depende apenas de ocultar componentes no frontend.
- Usuários sem recurso habilitado recebem resposta controlada ao tentar acessar a funcionalidade.
- O controle respeita o hospital/tenant configurado.

### Experiência do médico/aluno

#### US-24 - Consumir trilhas e pendências no navegador
Como médico/aluno, quero acessar minhas trilhas, aulas, avaliações e pendências pelo navegador, para cumprir atividades educacionais em desktop ou celular.

Padrão de interface: lista de trilhas, detalhe de trilha e fluxo de consumo.

Critérios de aceite:
- O médico/aluno visualiza apenas trilhas e pendências atribuídas a ele.
- A experiência funciona em desktop, tablet e celular pelo navegador.
- A tela mostra status de conclusão e pendências disponíveis.
- O médico/aluno não recebe IA para simulação, decisão clínica ou conduta.
- O acesso respeita autenticação, roles e `hospital_id`.

### Consistência e estados de interface

#### US-25 - Padronizar estados de tela e nomenclatura
Como gestor/admin hospitalar, quero telas com nomenclatura, estados vazios, loading e erro consistentes, para operar o produto sem ambiguidade.

Padrão de interface: estados padronizados em dashboards, listas, formulários e detalhes.

Critérios de aceite:
- Telas de painel, equipe hospitalar, trilhas, dúvidas e dashboard possuem estados de loading.
- Telas de painel, equipe hospitalar, trilhas, dúvidas e dashboard possuem estados de erro.
- Estados vazios indicam o que está ausente e, quando aplicável, oferecem CTA compatível com permissão do usuário.
- Textos não apresentam encoding quebrado.
- Botões e nomes de ações usam nomenclatura consistente para fluxos equivalentes.

## Requisitos Funcionais

### Painel executivo e fila de prioridades

#### RF-01 - Fila de prioridades
O sistema deve disponibilizar uma fila de prioridades educacionais para gestor/admin, contendo riscos e pendências acionáveis.

Relacionado a US-01.

#### RF-02 - Ordenação por severidade ou urgência
O sistema deve ordenar a fila de prioridades por severidade ou urgência calculada a partir dos dados internos disponíveis.

Relacionado a US-01, US-03.

#### RF-03 - Filtros da fila de prioridades
O sistema deve permitir filtrar prioridades por equipe, tipo de risco, severidade e status.

Relacionado a US-02.

#### RF-04 - Detalhe de prioridade
O sistema deve disponibilizar uma tela ou painel de detalhe para cada prioridade.

Relacionado a US-03.

#### RF-05 - Evidências da prioridade
O sistema deve exibir evidências relacionadas a cada prioridade, como atraso, inatividade, baixa adesão, dúvida recorrente, SLA estourado ou lacuna de conhecimento.

Relacionado a US-03.

### Risco educacional

#### RF-06 - Indicador de risco por equipe
O sistema deve calcular e exibir indicador de risco educacional por equipe com base em dados internos disponíveis.

Relacionado a US-04, US-06.

#### RF-07 - Indicador de risco por médico
O sistema deve calcular e exibir indicador ou status educacional por médico com base em dados internos disponíveis.

Relacionado a US-05, US-15.

#### RF-08 - Comparação entre equipes
O sistema deve permitir comparar equipes por indicadores educacionais disponíveis.

Relacionado a US-06.

#### RF-09 - Dados insuficientes
O sistema deve indicar quando não houver dados suficientes para calcular ou exibir um indicador.

Relacionado a US-04, US-05, US-06, US-08, US-12, US-14, US-15.

### Intervenções educacionais

#### RF-10 - Criação de intervenção
O sistema deve permitir criar intervenção educacional vinculada a uma prioridade, equipe, profissional ou trilha quando aplicável.

Relacionado a US-07.

#### RF-11 - Campos obrigatórios de intervenção
O sistema deve exigir objetivo, público-alvo e status inicial ao criar uma intervenção.

Relacionado a US-07.

#### RF-12 - Acompanhamento de intervenção
O sistema deve exibir status e indicadores disponíveis de acompanhamento de uma intervenção.

Relacionado a US-08.

#### RF-13 - Edição de intervenção
O sistema deve permitir edição de intervenções por usuários autorizados.

Relacionado a US-09.

#### RF-14 - Vínculo com origem
O sistema deve manter o vínculo entre intervenção e prioridade de origem quando a intervenção for criada a partir de uma prioridade.

Relacionado a US-07, US-08, US-09.

### Trilhas, aulas, avaliações e conteúdos

#### RF-15 - Gestão de trilhas
O sistema deve permitir listar, criar e editar trilhas educacionais do hospital por usuários autorizados.

Relacionado a US-10.

#### RF-16 - Associação de trilhas
O sistema deve permitir associar trilhas a equipes, médicos ou intervenções quando aplicável.

Relacionado a US-10, US-13, US-14, US-15.

#### RF-17 - Gestão de aulas e conteúdos
O sistema deve permitir criar e editar aulas e conteúdos de reforço vinculados a trilhas.

Relacionado a US-11.

#### RF-18 - Desempenho em avaliações
O sistema deve exibir resultados de avaliações disponíveis por trilha, equipe ou profissional.

Relacionado a US-12.

#### RF-19 - Perguntas com maior erro
O sistema deve identificar e exibir perguntas ou temas com maior erro quando os dados existirem.

Relacionado a US-12.

### Equipe hospitalar e dossiê gerencial

#### RF-20 - Vínculo médico-equipe
O sistema deve permitir registrar e atualizar vínculo entre médico e equipe dentro do mesmo hospital.

Relacionado a US-13.

#### RF-21 - Lista de médicos por equipe
O sistema deve exibir médicos vinculados a cada equipe.

Relacionado a US-13, US-14.

#### RF-22 - Dossiê gerencial de equipe
O sistema deve disponibilizar dossiê de equipe com médicos, indicadores educacionais, trilhas, dúvidas, intervenções e pendências disponíveis.

Relacionado a US-14.

#### RF-23 - Detalhe educacional do médico
O sistema deve disponibilizar detalhe educacional do médico com equipe, trilhas, conclusões, atrasos, desempenho e pendências disponíveis.

Relacionado a US-15.

### Dúvidas, SLA e recorrência

#### RF-24 - Lista de dúvidas
O sistema deve listar dúvidas do hospital com status, criticidade e informação de SLA quando disponíveis.

Relacionado a US-16.

#### RF-25 - Filtros de dúvidas
O sistema deve permitir filtrar dúvidas por status, criticidade, equipe e recorrência.

Relacionado a US-16.

#### RF-26 - Sinalização de SLA estourado
O sistema deve sinalizar dúvidas com SLA estourado.

Relacionado a US-16.

#### RF-27 - Temas recorrentes de dúvidas
O sistema deve identificar e exibir temas recorrentes em dúvidas quando houver dados suficientes.

Relacionado a US-17.

#### RF-28 - Navegação para dúvidas relacionadas
O sistema deve permitir navegar de um tema recorrente para as dúvidas relacionadas.

Relacionado a US-17.

### Escala e contexto operacional

#### RF-29 - Contexto interno de escala
O sistema deve exibir informações internas disponíveis de escala ou plantões associadas a equipes.

Relacionado a US-18.

#### RF-30 - Estado sem dados de escala
O sistema deve exibir estado vazio quando não houver dados internos de escala ou plantões.

Relacionado a US-18.

### Relatórios e exportações

#### RF-31 - Exportação CSV
O sistema deve permitir exportar dados operacionais em CSV por usuários autorizados.

Relacionado a US-19.

#### RF-32 - Exportação XLSX
O sistema deve permitir exportar dados operacionais em XLSX por usuários autorizados.

Relacionado a US-19.

#### RF-33 - Exportação com filtros
O sistema deve aplicar filtros ativos aos dados exportados quando a exportação for iniciada a partir de uma lista ou dashboard filtrado.

Relacionado a US-19.

### IA gerencial revisável

#### RF-34 - Resumo de dúvidas com IA
O sistema deve permitir gerar resumo revisável de dúvidas para gestor/admin autorizado.

Relacionado a US-20.

#### RF-35 - Sugestões educacionais com IA
O sistema deve permitir gerar sugestões revisáveis de conteúdo, trilha ou intervenção para gestor/admin autorizado.

Relacionado a US-21.

#### RF-36 - Revisão obrigatória de sugestões
O sistema deve exigir revisão do gestor/admin antes de transformar sugestão de IA em conteúdo, trilha ou intervenção.

Relacionado a US-21.

#### RF-37 - Bloqueio de IA para médico/aluno
O sistema não deve disponibilizar IA para médico/aluno durante simulações, decisões clínicas ou condutas.

Relacionado a US-20, US-21, US-24.

### Administração, permissões e planos

#### RF-38 - Gestão de usuários
O sistema deve permitir que administradores autorizados gerenciem usuários do hospital.

Relacionado a US-22.

#### RF-39 - Gestão de equipes
O sistema deve permitir que administradores autorizados gerenciem equipes do hospital.

Relacionado a US-22.

#### RF-40 - Controle de permissões no backend
O sistema deve validar permissões no backend para criação, edição, exportação e uso de IA gerencial.

Relacionado a US-07, US-09, US-19, US-20, US-21, US-22, US-23.

#### RF-41 - Controle de recursos por plano
O sistema deve controlar disponibilidade de funcionalidades conforme plano Essencial, Profissional ou Enterprise configurado para o hospital.

Relacionado a US-23.

### Experiência do médico/aluno

#### RF-42 - Trilhas e pendências do médico
O sistema deve permitir que médico/aluno visualize suas trilhas, aulas, avaliações e pendências atribuídas.

Relacionado a US-24.

#### RF-43 - Status de conclusão do médico
O sistema deve exibir status de conclusão e pendências educacionais para o médico/aluno.

Relacionado a US-24.

### Consistência de interface

#### RF-44 - Estados de loading
O sistema deve exibir estado de loading em dashboards, listas, formulários e detalhes que carregam dados assíncronos.

Relacionado a US-25.

#### RF-45 - Estados de erro
O sistema deve exibir estado de erro controlado quando uma consulta ou ação falhar.

Relacionado a US-25.

#### RF-46 - Estados vazios
O sistema deve exibir estados vazios específicos para listas, dashboards e detalhes sem dados.

Relacionado a US-01, US-02, US-12, US-17, US-18, US-25.

#### RF-47 - Nomenclatura consistente
O sistema deve usar nomenclatura consistente para ações, status e entidades equivalentes nas telas de gestor/admin.

Relacionado a US-25.

### Segurança e multi-tenant

#### RF-48 - Isolamento por hospital
Toda operação que leia ou altere dados educacionais, operacionais, usuários, equipes, médicos, dúvidas, trilhas, intervenções, exportações ou IA deve respeitar o `hospital_id` do usuário autenticado.

Relacionado a US-01 até US-25.

#### RF-49 - RLS como defesa adicional
As consultas e gravações no Supabase/PostgreSQL devem permanecer protegidas por políticas de RLS compatíveis com isolamento por hospital.

Relacionado a US-01 até US-25.

#### RF-50 - Proteção da service role
O sistema não deve expor `SUPABASE_SERVICE_ROLE_KEY` em rotas públicas ou no frontend.

Relacionado a US-22, US-23.

## Requisitos Não-Funcionais

### Performance

#### RNF-01 - Tempo de carregamento do painel executivo
O painel executivo do gestor/admin deve carregar a primeira visão útil em até 3 segundos em condições normais de rede e backend saudável.

Categoria: performance.

#### RNF-02 - Tempo de resposta para filtros
Filtros em listas e dashboards de prioridades, equipes, médicos, trilhas e dúvidas devem retornar resposta em até 2 segundos para volumes operacionais esperados do hospital.

Categoria: performance.

#### RNF-03 - Processamento assíncrono de agregados
Cálculos de risco educacional, agregados e materializações que possam bloquear requests devem ser executados por jobs Redis/Celery quando necessário.

Categoria: performance e confiabilidade.

#### RNF-04 - Exportações operacionais
Exportações CSV/XLSX devem ser processadas sem bloquear a navegação do usuário quando o volume de dados tornar a geração síncrona inadequada.

Categoria: performance.

### Segurança

#### RNF-05 - Isolamento multi-tenant
Nenhuma tela, API, exportação, job ou resposta de IA deve retornar dados de `hospital_id` diferente do usuário autenticado.

Categoria: segurança.

#### RNF-06 - Autorização no backend
Todas as ações protegidas devem validar role e permissão no backend, mesmo quando o frontend ocultar botões ou menus.

Categoria: segurança.

#### RNF-07 - Proteção de secrets
Secrets, chaves Supabase e credenciais de provedores de IA não devem ser expostos no frontend, logs, mensagens de erro ou rotas públicas.

Categoria: segurança.

#### RNF-08 - Logs sem dados sensíveis
Logs e erros não devem registrar dados sensíveis de pacientes, médicos, credenciais, tokens ou chaves internas.

Categoria: segurança.

#### RNF-09 - IA restrita a apoio gerencial
Recursos de IA devem ser limitados a apoio revisável para gestor/admin e não devem orientar médico/aluno em simulações, decisões clínicas ou condutas.

Categoria: segurança e governança.

### Usabilidade

#### RNF-10 - Responsividade para gestor/admin
As telas de gestor/admin devem ser utilizáveis em desktop/notebook e permitir consulta rápida em tablet e celular, sem textos quebrados, componentes estourados ou navegação bloqueada.

Categoria: usabilidade.

#### RNF-11 - Responsividade para médico/aluno
As telas de trilhas, aulas, avaliações e pendências do médico/aluno devem funcionar adequadamente no navegador em celular.

Categoria: usabilidade.

#### RNF-12 - Estados consistentes
Dashboards, listas, formulários e detalhes devem ter estados de loading, erro e vazio consistentes.

Categoria: usabilidade.

#### RNF-13 - Legibilidade e encoding
Textos da interface e documentos do produto devem preservar acentuação em português brasileiro e não apresentar mojibake.

Categoria: usabilidade.

### Confiabilidade

#### RNF-14 - Idempotência de jobs
Jobs Celery relacionados a agregados, risco educacional, materializações ou processamento assíncrono devem ser idempotentes e seguros para retry.

Categoria: confiabilidade.

#### RNF-15 - Falha controlada de IA
Quando o provedor de IA estiver indisponível, os fluxos manuais de gestão de dúvidas, trilhas, conteúdos e intervenções devem continuar funcionando.

Categoria: confiabilidade.

#### RNF-16 - Degradação para dados ausentes
Quando dados de escala, avaliação, dúvidas, vínculo médico-equipe ou indicadores estiverem ausentes, o sistema deve exibir estado controlado em vez de erro genérico.

Categoria: confiabilidade e usabilidade.

### Compatibilidade e plataforma

#### RNF-17 - Web responsiva sem app nativo
O produto deve funcionar no navegador web responsivo sem exigir app nativo, offline avançado ou PWA completo nesta sprint.

Categoria: plataforma.

#### RNF-18 - Arquitetura existente
A implementação deve respeitar a stack existente do projeto, sem migração de framework ou dependência obrigatória de integrações hospitalares externas.

Categoria: arquitetura.

#### RNF-19 - Exportação sem PDF prioritário
O MVP deve priorizar exportações CSV/XLSX e não deve tratar PDF como requisito prioritário.

Categoria: escopo e plataforma.

