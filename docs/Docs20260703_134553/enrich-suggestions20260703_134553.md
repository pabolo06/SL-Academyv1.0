# Sugestões de enriquecimento da SPEC - Gestor, Painel operacional e funcionalidades gerenciais

## Cockpit gerencial por equipe

- **E1** [PENDENTE] [Cockpit gerencial por equipe] A SPEC define fila por equipe, mas não define o que acontece com médicos sem equipe principal ativa. Dúvidas, trilhas atrasadas e intervenções desses médicos podem desaparecer da visão operacional ou exigir uma regra explícita.
  Opções: a) criar grupo virtual "Sem equipe" somente para leitura e priorização b) excluir médicos sem equipe do cockpit e mostrar alerta administrativo c) bloquear sinais gerenciais até que o médico seja vinculado a uma equipe
  Sugestão: opção a - preserva visibilidade operacional sem criar entidade persistida nem mascarar pendências.

- **E2** [PENDENTE] [Cockpit gerencial por equipe] A SPEC define `partial_data`, mas não especifica quais fontes podem falhar parcialmente nem como isso aparece no payload e na UI.
  Opções: a) retornar `partial_data_sources` com nomes das fontes afetadas e aviso discreto na UI b) usar apenas booleano global e log backend c) transformar qualquer falha parcial em erro 500
  Sugestão: opção a - evita ambiguidade de diagnóstico e permite degradar cockpit/dossiês sem quebrar a tela.

- **E3** [PENDENTE] [Cockpit gerencial por equipe] A SPEC informa limites de volume e SLA de 2 segundos, mas não define paginação/limite para endpoints de listagem como cockpit, dúvidas gerenciais, intervenções e indicadores.
  Opções: a) offset pagination com `limit` padrão 50 e máximo 100 b) cursor pagination por `created_at/id` c) sem paginação no MVP, confiando nos limites de volume
  Sugestão: opção a - é simples de implementar no padrão atual e evita respostas grandes em dúvidas/intervenções.

## Equipes hospitalares e vínculo médico equipe

- **E4** [PENDENTE] [Equipes hospitalares e vínculo médico equipe] A SPEC não define restrições de tamanho e normalização para nomes de equipe, busca e campos administrativos relacionados.
  Opções: a) nome de equipe 2-80 caracteres, trim obrigatório, unicidade case-insensitive por hospital; busca até 100 caracteres b) nome 1-120 caracteres sem regra adicional c) reaproveitar apenas `CHECK length(trim(name)) > 0`
  Sugestão: opção a - reduz duplicidades acidentais e dá limite claro para validação frontend/backend.

- **E5** [PENDENTE] [Equipes hospitalares e vínculo médico equipe] A SPEC diz que equipes inativas ficam no histórico, mas não define se aparecem no cockpit, filtros e criação de novas intervenções.
  Opções: a) cockpit e novos vínculos/intervenções usam apenas equipes ativas por padrão; dossiês e histórico aceitam inativas b) tudo mostra ativas e inativas sempre c) equipes inativas ficam ocultas de todas as telas operacionais
  Sugestão: opção a - mantém histórico auditável sem direcionar novas ações para equipes inativas.

## Dossiê gerencial de equipe e médico

- **E6** [PENDENTE] [Dossiê gerencial de equipe e médico] A SPEC lista seções dos dossiês, mas não define limites por seção nem ordenação interna de médicos, dúvidas, trilhas, intervenções e sinais de escala.
  Opções: a) limitar cada seção a 10 itens, ordenados por severidade e recência, com link "ver todos" para telas filtradas b) retornar todos os itens no dossiê c) limitar apenas no frontend sem contrato backend
  Sugestão: opção a - mantém dossiês densos e previsíveis sem respostas grandes.

## Risco educacional explicável

- **E7** [PENDENTE] [Risco educacional explicável] A SPEC permite score interno 0-100 e define alguns fatores, mas não define pesos, thresholds de `Alto/Medio/Baixo` nem regras de desempate, exceto uma combinação obrigatória.
  Opções: a) definir matriz simples de pontos por fator e thresholds fixos b) classificar por regras determinísticas sem score numérico c) deixar pesos em configuração futura e usar heurística inicial documentada
  Sugestão: opção a - torna o cálculo testável e evita que cada implementação invente a priorização.

- **E8** [PENDENTE] [Risco educacional explicável] A SPEC cita baixa conclusão, atraso, queda no pós-teste, baixo engajamento e inatividade, mas não define os thresholds desses sinais.
  Opções: a) definir thresholds MVP: conclusão baixa <70%, queda pós-teste >=10 pontos, inatividade >=14 dias, atraso por `micro_learning_tasks.due_date` vencida ou trilha exigida em escala sem conclusão b) deixar todos os thresholds configuráveis via env c) remover esses fatores do MVP até haver definição
  Sugestão: opção a - cria critérios objetivos e testáveis com os dados já previstos.

## Central de dúvidas gerencial com SLA e criticidade

- **E9** [PENDENTE] [Central de dúvidas gerencial com SLA e criticidade] A SPEC exige recorrência por equipe, trilha ou tema, mas não define janela temporal, quantidade mínima, se considera respondidas e como agrupa tema ausente.
  Opções: a) recorrente = 3 ou mais dúvidas nos últimos 30 dias no mesmo grupo, considerando pendentes e respondidas, ignorando tema nulo b) recorrente = 2 ou mais dúvidas pendentes no mesmo grupo, sem janela c) recorrência só por tema revisado manualmente
  Sugestão: opção a - equilibra sensibilidade operacional e evita ruído de casos isolados.

- **E10** [PENDENTE] [Central de dúvidas gerencial com SLA e criticidade] A revisão de criticidade aceita `theme`, mas não define limite, normalização, remoção de tema nem comportamento quando só o tema muda.
  Opções: a) `theme` opcional até 80 caracteres, trim, string vazia remove tema; PATCH pode alterar criticidade e/ou tema b) tema obrigatório sempre que revisar criticidade c) tema livre sem limite no MVP
  Sugestão: opção a - preserva controle humano e evita temas duplicados por espaços/entradas vazias.

## Trilhas com indicadores gerenciais

- **E11** [PENDENTE] [Trilhas com indicadores gerenciais] A SPEC não define exatamente como calcular conclusão, atraso, médias de pré/pós-teste e perguntas com maior erro por trilha/equipe.
  Opções: a) conclusão = médicos com todas as aulas da trilha concluídas por tentativas completas; médias usam última tentativa completa por aula/tipo; maior erro vem de respostas de pós-teste agregadas b) usar qualquer tentativa existente como conclusão c) depender apenas de `micro_learning_tasks`
  Sugestão: opção a - usa fontes educacionais previstas e evita inflar conclusão por tentativas parciais.

## Intervenções educacionais

- **E12** [PENDENTE] [Intervenções educacionais] A SPEC diz que `result_note` pode ser obrigatório "quando o fluxo exigir fechamento", mas não define esse fluxo.
  Opções: a) exigir `result_note` de 10-1000 caracteres ao mudar status para `completed` b) nunca exigir `result_note` no MVP c) exigir apenas quando a intervenção estiver atrasada
  Sugestão: opção a - garante rastreabilidade mínima para conclusão sem bloquear cancelamentos.

- **E13** [PENDENTE] [Intervenções educacionais] A SPEC não define limites de texto para título, descrição, fator de origem e observação de intervenção.
  Opções: a) título 3-120 caracteres, descrição até 2000, `origin_factor` até 120, `result_note` até 1000 b) limites amplos de 5000 para todos os campos c) confiar apenas no banco com `TEXT`
  Sugestão: opção a - dá validação consistente e evita payloads excessivos.

## Escala conectada aos dados educacionais

- **E14** [PENDENTE] [Escala conectada aos dados educacionais] A SPEC fala em plantão próximo/exposição em escala, mas não define janela temporal nem quais status de escala contam.
  Opções: a) considerar slots nos próximos 7 dias em escalas publicadas ou ativas, combinados com lacuna educacional b) considerar qualquer slot futuro independentemente do status da escala c) considerar apenas a semana corrente
  Sugestão: opção a - foca risco operacional próximo sem gerar prioridade por escalas rascunho.

## IA de apoio gerencial

- **E15** [PENDENTE] [IA de apoio gerencial] A SPEC define polling de IA com `queued/running/completed/failed`, mas o código existente de tarefas usa estados Celery como `PENDING`, `PROCESSING`, `SUCCESS`, `FAILURE`, `RETRY`. Falta decidir se haverá tradução de estados.
  Opções: a) backend traduz estados Celery para `queued/running/completed/failed` nos endpoints gerenciais b) frontend aceita os estados Celery atuais c) manter os dois formatos conforme origem da tarefa
  Sugestão: opção a - mantém contrato gerencial limpo e evita vazamento de detalhe técnico para a UI.

- **E16** [PENDENTE] [IA de apoio gerencial] A SPEC não define intervalo de polling, timeout máximo e comportamento quando a tarefa de IA demora ou falha.
  Opções: a) polling a cada 2 segundos por até 60 segundos, depois mostrar timeout recuperável; `failed` exibe erro genérico e opção tentar novamente b) polling indefinido até completar c) polling manual apenas por botão atualizar
  Sugestão: opção a - limita espera do usuário e reduz carga no backend.

## Permissões e papéis

- **E17** [PENDENTE] [Permissões e papéis] O resumo cita "administradores gerenciais de apoio", mas a SPEC restringe rotas novas a `role = "manager"` e o schema lista apenas `manager` e `doctor`.
  Opções: a) esclarecer que "administradores gerenciais de apoio" usam o mesmo `role = "manager"` no MVP b) criar novo papel `admin`/`manager_admin` c) remover a menção a administradores gerenciais de apoio
  Sugestão: opção a - resolve a ambiguidade sem ampliar o modelo de autorização.

## Textos e estados de interface

- **E18** [PENDENTE] [Textos e estados de interface] A SPEC define estados de loading, vazio e erro, mas não especifica copy final para mensagens vazias, erros recuperáveis, sucesso de mutações e confirmações.
  Opções: a) adicionar copy mínima por tela para vazio/erro/sucesso/confirmação b) deixar copy para o desenvolvedor seguir o padrão existente c) criar task separada de UX writing fora da SPEC
  Sugestão: opção a - evita textos inconsistentes em fluxos críticos como equipe, dúvida e intervenção.

