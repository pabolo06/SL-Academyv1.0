# Sugestões de enriquecimento — Resultados operacionais do PA

## Contratos e API

- **E1** [APLICADO] [CONTRATOS E API] O endpoint de correção diverge entre os documentos: o PRD define `POST /api/manager/pa-results/entries/{result_id}/correction`, enquanto a SPEC define `PATCH /api/manager/pa-results/entries/{result_id}`.
  Opções: a) padronizar como `POST .../entries/{result_id}/correction`; b) padronizar como `PATCH .../entries/{result_id}`; c) outro contrato explícito.
  Sugestão: opção [a] - mantém a correção como uma operação que cria uma nova versão e alinha o PRD ao endpoint de anulação, também orientado a ação.

- **E2** [APLICADO] [CONTRATOS E API] Os status HTTP estão listados, mas o formato JSON dos erros não está definido, incluindo código estável, mensagem, campos inválidos, competências pendentes e conflito de versão.
  Opções: a) reutilizar exatamente o envelope de erro existente; b) criar envelope próprio do domínio; c) retornar somente a mensagem genérica do middleware.
  Sugestão: opção [a] - preserva o contrato transversal e permite que a UI trate validação, autorização e concorrência sem interpretar texto livre.

- **E3** [APLICADO] [CONTRATOS E API] Não há limites explícitos para tamanho de nome de convênio, motivo de correção/anulação, valor máximo dos contadores nem quantidade máxima de caracteres nos filtros de consulta.
  Opções: a) definir limites numéricos no Pydantic e no banco; b) herdar limites globais já existentes, documentando-os; c) aceitar qualquer valor suportado pelo tipo `integer`/`text`.
  Sugestão: opção [a] - evita payloads abusivos e deixa o comportamento de validação reproduzível entre frontend, backend e banco.

## Dados, T0 e análise

- **E4** [APLICADO] [DADOS E T0] A SPEC diz que o T0 é a primeira data do atingimento e que a elegibilidade é reavaliada em conclusões, atribuições e mudanças de campanha, mas não define o instante de referência quando uma conclusão ou mudança de composição faz o percentual cruzar 70%, nem como converter esse instante para `t0_date` no fuso do hospital.
  Opções: a) usar o timestamp do evento que causou o cruzamento, convertido para a data local do hospital; b) usar o fim do dia local após consolidar todos os eventos; c) recalcular em lote por competência/data de processamento.
  Sugestão: opção [a] - preserva a noção de primeiro atingimento e evita que o horário do servidor ou um lote posterior mova o marco.

- **E5** [APLICADO] [DADOS E T0] Não está definido o que acontece quando a trilha não possui nenhuma aula não excluída: pela regra de “todas as aulas”, a conclusão integral poderia ser considerada verdadeira para todos os elegíveis.
  Opções: a) considerar a trilha inválida para T0 e manter `pending`; b) considerar conclusão integral como verdadeira; c) rejeitar a campanha no contexto enquanto não houver aula válida.
  Sugestão: opção [c] - evita um T0 automático baseado em uma trilha sem conteúdo avaliável e dá um erro de configuração acionável.

- **E6** [APLICADO] [DADOS E T0] A coluna `pa_sector_t0.created_by` é obrigatória, mas o T0 pode ser criado por uma reavaliação automática disparada por conclusão, atribuição ou campanha; não está definido qual ator será persistido e auditado nesse caso.
  Opções: a) usar um ator técnico fixo e registrar o evento disparador nos metadados; b) usar o usuário que causou o evento quando houver; c) permitir `created_by` nulo para processos automáticos.
  Sugestão: opção [a] - mantém a FK e a autoria técnica consistente, sem atribuir incorretamente o marco a um gestor que apenas consultou ou iniciou outra operação.

- **E7** [APLICADO] [DADOS E ANÁLISE] Para janelas de 60/90 dias, a SPEC define as competências incluídas e as fórmulas mensais, mas não define como consolidar taxas: somar numeradores e denominadores antes de dividir ou calcular a média das taxas mensais.
  Opções: a) somar numeradores e denominadores e calcular uma taxa ponderada; b) calcular a média simples das taxas mensais aplicáveis; c) exibir ambos os métodos.
  Sugestão: opção [a] - representa a taxa do conjunto de casos da janela e mantém coerência com os contadores operacionais agregados.

- **E8** [APLICADO] [DADOS E ANÁLISE] O painel deve bloquear a comparação quando o T0 está pendente, mas o contrato de `analysis` não define se `before`/`after` ficam nulos, se recebem estado `comparison_unavailable` ou se somente a série mensal é retornada.
  Opções: a) retornar séries e dados mensais, com `before`/`after` nulos e estado explícito de comparação indisponível; b) retornar somente o bloco `t0` sem indicadores; c) retornar indicadores calculados mesmo sem comparação.
  Sugestão: opção [a] - mantém os lançamentos úteis para o gestor sem sugerir uma comparação temporal ainda inválida.

- **E9** [APLICADO] [DADOS E VERSIONAMENTO] Depois de uma anulação, `current_version_id` fica nulo e a SPEC não define se o contexto pode ser reaberto, corrigido ou lançado novamente; ao mesmo tempo, a unicidade do contexto impede um novo `POST` comum.
  Opções: a) anulação permanente, sem reabertura; b) permitir uma operação explícita de reabertura que crie nova versão; c) permitir novo lançamento para o mesmo contexto após anulação.
  Sugestão: opção [b] - permite recuperação controlada sem apagar a anulação nem abrir uma segunda cadeia de versões.

- **E10** [APLICADO] [DADOS E AUDITORIA] A SPEC exige auditoria para as mutações e para criação do T0, mas não define os valores de `event_type` nem onde o motivo e os valores anterior/novo serão colocados no schema existente de `audit_logs_immutable`.
  Opções: a) definir catálogo fixo de eventos e payload JSON versionado em `old_value`/`new_value`; b) criar colunas específicas para motivo e operação; c) reutilizar texto livre do logger existente.
  Sugestão: opção [a] - aproveita o schema existente sem perder compatibilidade nem exigir colunas diferentes por mutação.

## Operação e dados de consulta

- **E11** [APLICADO] [OPERAÇÃO E CONSULTAS] As listas de lançamentos, histórico e convênios não têm paginação, tamanho de página, ordenação padrão ou limite de histórico.
  Opções: a) definir paginação por cursor e ordenação estável; b) definir paginação por offset com tamanho fixo; c) manter respostas sem paginação no MVP.
  Sugestão: opção [a] - evita respostas ilimitadas e mantém estabilidade quando novas versões são inseridas durante a navegação.

- **E12** [APLICADO] [OPERAÇÃO E RESILIÊNCIA] A SPEC define rate limits, mas não define timeout por operação nem o comportamento quando Redis/cache ou uma RPC fica indisponível.
  Opções: a) herdar timeouts e política de indisponibilidade globais existentes, documentando o fallback; b) definir timeouts e respostas específicas por endpoint; c) aguardar indefinidamente até a infraestrutura responder.
  Sugestão: opção [a] - mantém comportamento operacional uniforme e evita que a feature invente uma política isolada.

## Interface, copy e responsividade

- **E13** [APLICADO] [INTERFACE E COPY] Há estados gerais, mas não há textos canônicos e ações para listas vazias, sucesso de mutações, erro de rede, ausência de campanhas/setores/convênios, ausência de lançamentos e histórico inexistente.
  Opções: a) definir copy e ação por estado nesta SPEC; b) reutilizar o catálogo de mensagens gerenciais existente; c) deixar cada componente definir seus próprios textos.
  Sugestão: opção [b] - preserva consistência de linguagem e reduz divergência entre as quatro páginas.

- **E14** [APLICADO] [INTERFACE ANALÍTICA] O requisito de gráficos indica eixo Y percentual para cada indicador, mas `pa_volume` não tem taxa percentual e retorna `rate_percent = null`.
  Opções: a) gráfico de volume usa eixo de contagem e os demais usam percentual; b) não exibir gráfico para volume; c) usar dois eixos no mesmo gráfico.
  Sugestão: opção [a] - representa corretamente o indicador sem esconder informação nem introduzir complexidade de escala dupla.

- **E15** [APLICADO] [RESPONSIVIDADE] A SPEC permite rolagem horizontal da tabela, mas não define breakpoints nem o comportamento móvel dos filtros, navegação local, gráficos, diálogos de confirmação e timeline de versões.
  Opções: a) explicitar breakpoints e regras móveis nesta SPEC; b) herdar os breakpoints e padrões responsivos do design system existente; c) tratar apenas desktop no MVP.
  Sugestão: opção [b] - mantém a feature alinhada ao shell gerencial sem criar uma grade responsiva paralela.

- **E16** [APLICADO] [INTERFACE E ERROS] O comportamento de erro de rede/servidor e de nova tentativa não está definido: não está claro quando preservar o contexto, quando limpar dados antigos e se existe ação de “Tentar novamente” para análise e mutações.
  Opções: a) reutilizar o padrão global de erro/retry e definir que mutações nunca são repetidas automaticamente; b) definir retry automático por endpoint; c) exigir recarregamento completo da página.
  Sugestão: opção [a] - evita duplicidade em mutações e mantém uma recuperação previsível para consultas idempotentes.
