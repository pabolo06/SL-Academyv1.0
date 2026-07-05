# Sugestões de Enriquecimento - SPEC

## Feature: Assistente IA do Gestor

- **E1** [APLICADO] [Assistente IA do Gestor] A SPEC exige polling finito e tratamento de `PENDING`, `PROCESSING`, `RETRY`, `SUCCESS`, `FAILURE` e timeout, mas não fixa o intervalo, o número máximo de tentativas nem a copy visível de cada estado. O código existente usa 30 tentativas a cada 1,5s; sem explicitar isso, o desenvolvedor pode alterar o comportamento sem querer.
  Opções: a) preservar 30 tentativas a cada 1,5s e padronizar as mensagens existentes b) definir novos valores de polling e novas mensagens c) deixar o intervalo como constante técnica configurável sem copy específica
  Sugestão: opção a - reduz risco, mantém o comportamento atual e elimina ambiguidade de UI.

- **E2** [APLICADO] [Assistente IA do Gestor] O `context` do Assistente IA tem limite de 500 caracteres no modelo backend, mas a SPEC não define limites para quantidade de mensagens, tamanho máximo de `messages[].content` nem comportamento para conteúdo vazio/apenas espaços. Isso deixa validação de input e erro 400 em aberto.
  Opções: a) preservar apenas validação mínima atual e documentar que limites adicionais ficam fora do escopo b) definir limite explícito de mensagens e caracteres por mensagem nesta feature c) validar somente no frontend, sem mudança backend
  Sugestão: opção a - a feature é de limpeza/restrição; não ampliar validação evita escopo novo.

## Feature: Remoção de CDSS Médico do Fluxo Ativo

- **E3** [APLICADO] [CDSS Médico] A SPEC diz que `/cdss` deve ser bloqueada por `frontend/middleware.ts` para `doctor`, mas o middleware real só consegue ler o cookie leve `sl_session_presence`, sem papel do usuário. Falta decidir como o papel será conhecido nesse bloqueio visual.
  Opções: a) ajustar o requisito para proteção visual por `ProtectedRoute`/cliente após carregar `useAuth`, mantendo o middleware apenas para presença de sessão b) gravar também o papel em cookie leve para o middleware redirecionar `doctor` c) redirecionar qualquer acesso a `/cdss` no middleware, independentemente do papel
  Sugestão: opção a - combina com a arquitetura atual e evita colocar papel em cookie de UX.

- **E4** [APLICADO] [CDSS Médico] A SPEC manda neutralizar `frontend/app/cdss/page.tsx`, mas não define exatamente o que essa rota deve renderizar ou fazer quando acessada por usuário autenticado. O arquivo atual mostra manutenção para `doctor` e ainda mantém código de chat abaixo de uma flag.
  Opções: a) transformar `/cdss` em redirect client-side para `/dashboard` para qualquer usuário b) manter uma página mínima sem chat, sem perguntas sugeridas e sem input, com copy neutra e botão para voltar ao dashboard c) tornar `/cdss` uma página técnica `manager-only` sem item de navegação
  Sugestão: opção b - preserva compatibilidade de rota sem promover CDSS como produto ativo.

- **E5** [APLICADO] [CDSS Médico] A SPEC define que `cdssApi.ask` deve retornar `CdssTaskAccepted`, mas não explicita se `frontend/app/cdss/page.tsx` deve remover totalmente imports, tipos e componentes de citação ligados a `CdssResponse`. Sem isso, pode sobrar código morto de chat clínico ativo.
  Opções: a) exigir remoção de todo código de chat/citações/input de `app/cdss/page.tsx` b) permitir código morto atrás de flag `MAINTENANCE=true` desde que não renderize c) mover esse código para arquivo arquivado fora de rota ativa
  Sugestão: opção a - busca negativa fica mais confiável e evita reativação acidental.

## Feature: Watcher e Saúde Ocupacional Manager-only

- **E6** [APLICADO] [Watcher/Ocupacional] As listagens técnicas preservadas não têm decisão clara de paginação/limites. `occupational.py` usa `.limit(50)`, enquanto `watcher.py` lista alertas sem limite. A SPEC pede filtros, mas não define se deve preservar ou padronizar limites.
  Opções: a) preservar comportamento atual: Occupational limitado a 50 e Watcher sem paginação nova b) aplicar limite padrão 50 também em Watcher c) introduzir paginação explícita por `limit`/`offset` nos dois módulos
  Sugestão: opção a - menor risco e sem mudança funcional além da restrição por papel.

- **E7** [APLICADO] [Saúde Ocupacional/Burnout] A SPEC declara `task_status=pending|passed|failed` em `GET /api/occupational/micro-learning`, mas não define o erro para valor inválido. O código atual aceitaria qualquer string e retornaria lista vazia.
  Opções: a) preservar comportamento atual e documentar que status inválido retorna lista vazia b) validar e retornar HTTP 400 para status fora de `pending|passed|failed` c) normalizar status inválido para `pending`
  Sugestão: opção a - evita ampliar escopo de validação nesta feature.

- **E8** [APLICADO] [Watcher] A SPEC define `severity` de `clinical_alerts` como `info|warning|critical`, mas o tipo frontend atual `AlertSeverity` inclui `high|medium|low|info`. Falta decidir se a feature deve alinhar esse tipo técnico mesmo sem exposição visual ativa.
  Opções: a) atualizar `AlertSeverity` para `info|warning|critical` b) manter o tipo atual por ser cliente técnico não promovido c) aceitar temporariamente união ampla `info|warning|critical|high|medium|low`
  Sugestão: opção a - reduz inconsistência de contrato sem criar nova UI.

## Feature: Navegação, Header, Banner e Realtime

- **E9** [APLICADO] [SystemHealthBanner] A SPEC diz que o banner pode mencionar workers Celery, mas não define a copy final sem `burnout`. O desenvolvedor ainda precisa inventar o texto.
  Opções: a) usar “Alerta de sistema: Workers de processamento (Celery) estão inacessíveis. Processamentos assíncronos podem estar parados. Verifique o painel Railway.” b) usar texto genérico sem citar Celery c) ocultar o banner enquanto não houver copy aprovada
  Sugestão: opção a - mantém utilidade operacional e remove a promoção de burnout.

## Feature: Jobs e Deploy

- **E10** [APLICADO] [Cron Railway Ocupacional] A SPEC permite remover ou alterar `railway.cron.json`, mas não decide qual abordagem deve ser usada. Isso muda o diff esperado e o comportamento do deploy.
  Opções: a) remover `railway.cron.json` do repositório b) manter o arquivo sem `deploy.startCommand` de cron ocupacional c) alterar o `startCommand` para comando inofensivo/documental
  Sugestão: opção a - elimina a rotina ativa com menor ambiguidade.

## Feature: Testes e Validação

- **E11** [APLICADO] [Testes/Validação] A SPEC aceita teste frontend automatizado ou evidência reproduzível por busca quando teste direto não for viável, mas não define qual será o mínimo obrigatório desta entrega. Isso deixa o implementador decidir entre Playwright, Jest ou apenas comandos de busca.
  Opções: a) exigir teste automatizado frontend para navegação/IA e manter buscas como complemento b) aceitar busca automatizada documentada + typecheck como mínimo frontend c) exigir Playwright E2E para `/cdss` e navegação
  Sugestão: opção b - proporcional ao risco e ao caráter de limpeza, sem criar dependência frágil de sessão E2E.
