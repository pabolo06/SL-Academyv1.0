# Sugestoes de enriquecimento - SPEC de seguranca

## Modelo de sessao e banco

- **E1** [APLICADO] [MODELO DE SESSAO E REVOGACAO] A SPEC exige revogacao por `session_id`/`jti` e que outra sessao do mesmo usuario permaneça valida, mas a implementacao atual grava tokens Redis em chaves por `user_id` e o cookie criado ainda nao contem `session_id` nem `jti`.
  Opcoes: a) criar um `session_id` unico por login, derivar chaves Redis por sessao e persistir esse identificador no cookie cifrado; b) manter uma unica sessao/token por usuario e revogar globalmente; c) aceitar somente Bearer com `jti` para revogacao por dispositivo.
  Sugestao: opcao a - e a unica que atende simultaneamente ao logout por dispositivo, a preservacao de outra sessao e a exigencia de chaves Redis por sessao.

- **E2** [APLICADO] [MODELO DE SESSAO E REVOGACAO] A FK proposta de `session_revocations.user_id` para `auth.users(id)` nao define `ON DELETE`; isso pode impedir a exclusao da conta ou apagar em cascata o registro necessario para invalidar um cookie copiado.
  Opcoes: a) `ON DELETE CASCADE`; b) manter registro de revogacao apos a exclusao, sem FK direta ou com tabela de sujeitos/tombstones; c) `ON DELETE SET NULL`, tornando `user_id` nullable.
  Sugestao: opcao b - preserva a evidencia de revogacao e evita que a exclusao do usuario reative uma sessao local que nao consulta mais o Auth.

- **E3** [APLICADO] [MODELO DE SESSAO E REVOGACAO] A regra que diferencia revogacao global (`session_id` nulo) de revogacao por sessao nao esta definida, nem o tratamento de registros legados sem `session_id`/`jti`.
  Opcoes: a) linha global invalida toda sessao criada antes de `revoked_at`, linha com identificador invalida somente a correspondencia; b) toda linha e global por usuario; c) registros legados sao ignorados apos uma data de migracao.
  Sugestao: opcao a - permite compatibilidade com a migration 032 e torna a consulta implementavel sem inferencias.

- **E4** [APLICADO] [MODELO DE SESSAO E REVOGACAO] A SPEC permite token bruto no cookie quando o armazenamento server-side falhar, mas tambem exige remoção dos tokens Redis na revogacao; nesse fallback, um token copiado nao pode ser removido.
  Opcoes: a) falhar login/refresh com `503` se o armazenamento server-side nao estiver disponivel; b) manter fallback cifrado no cookie e aceitar a limitacao documentada; c) usar somente memoria local com politica de indisponibilidade.
  Sugestao: opcao a - evita que a indisponibilidade de Redis elimine a garantia de revogacao server-side.

## SEC-001 - Rate limiting

- **E5** [APLICADO] [SEC-001 RATE LIMITING] O fallback local nao tem capacidade, janela, politica de limpeza, comportamento com varios workers/processos nem cabecalho de retry definidos; `503` e `429` aparecem como alternativas igualmente aceitas.
  Opcoes: a) sem fallback: `503` com `Retry-After`; b) fallback por processo de 5 tentativas/15 minutos, com limite de memoria e `429`; c) fallback compartilhado em outro datastore.
  Sugestao: opcao a - mantem uma semantica deterministica e evita que varios processos contornem um fallback local.

## SEC-002 - Revogacao fail-closed

- **E6** [APLICADO] [SEC-002 REVOGACAO] A SPEC aceita `401` ou `503` para falha da fonte de revogacao, mas o frontend limpa a sessao em qualquer `401`; falta separar sessao invalida de dependencia indisponivel.
  Opcoes: a) `401` somente para ausente/expirada/revogada e `503` com codigo estavel para banco/Redis indisponivel; b) sempre `401` para ocultar a dependencia; c) sempre `503` para qualquer falha de autenticacao.
  Sugestao: opcao a - evita logout involuntario durante uma falha transitória e permite teste de contrato preciso.

## SEC-003 - Exclusao de conta

- **E7** [APLICADO] [SEC-003 EXCLUSAO DE CONTA] A operacao envolve Postgres, Supabase Auth e Redis, mas a SPEC diz “antes ou atomicamente” sem definir a ordem, a recuperacao apos falha parcial ou a idempotencia de uma nova tentativa.
  Opcoes: a) revogar, marcar exclusao pendente, apagar dados/Auth e concluir em saga idempotente; b) revogar e executar tudo na requisicao, retornando erro permanente se qualquer etapa falhar; c) mover a exclusao para tarefa assíncrona com status consultavel.
  Sugestao: opcao a - reconhece que nao ha transacao ACID unica entre os tres sistemas e permite retry sem sucesso parcial.

## SEC-004 - Mudanca de papel

- **E8** [APLICADO] [SEC-004 MUDANCA DE PAPEL] O payload documentado diverge do modelo existente: a rota aceita `full_name`, mas a SPEC omite esse campo; `role: null` esta documentado, mas no codigo significa “nao alterar”.
  Opcoes: a) documentar o payload completo e usar ausencia para “nao alterar”, rejeitando `null` para role; b) permitir `null` como valor de role; c) remover `full_name` do contrato e da rota.
  Sugestao: opcao a - preserva PATCH parcial e evita que `null` tenha dois significados.

- **E9** [APLICADO] [SEC-004 MUDANCA DE PAPEL] Nao esta definido se a revogacao ao mudar o papel invalida tambem a sessao do gestor que executou a alteracao, nem como esse gestor continua usando a aplicacao depois do `200`.
  Opcoes: a) revogar todas as sessoes do alvo, inclusive a atual quando o alvo for o proprio gestor; b) revogar somente sessoes anteriores e preservar a requisicao atual; c) revogar todas e exigir novo login para qualquer alvo.
  Sugestao: opcao a - torna a regra “todas as sessoes antigas” objetiva; a resposta deve indicar que a proxima requisicao pode exigir novo login.

## SEC-005 - CSRF

- **E10** [APLICADO] [SEC-005 CSRF] Com frontend em Vercel e API em Railway, o cookie `sl_academy_csrf` emitido pela API e host-only da API e nao pode ser lido por `document.cookie` no frontend; o contrato atual nao consegue fornecer o header exigido.
  Opcoes: a) expor um endpoint same-origin/BFF no frontend; b) criar endpoint autenticado que devolva o token CSRF no corpo/header e mantê-lo somente em memoria no frontend, vinculando-o ao cookie da API; c) hospedar API e frontend sob a mesma origem/site.
  Sugestao: opcao b - exige menor mudanca de topologia e preserva a proibicao de `localStorage`, desde que o endpoint tenha CORS/credenciais e validacao de origem definidos.

- **E11** [APLICADO] [SEC-005 CSRF] A rotacao do token em `/api/auth/me` e `/api/auth/refresh` nao define o que ocorre com requisicoes concorrentes, multiplas abas ou um retry que ainda usa o token anterior.
  Opcoes: a) nao rotacionar a cada chamada, apenas emitir quando ausente ou renovar por TTL; b) aceitar token anterior por uma janela curta e por sessao; c) invalidar imediatamente o anterior e serializar todas as chamadas no frontend.
  Sugestao: opcao b - reduz falhas intermitentes sem deixar o token anterior valido indefinidamente.

- **E12** [APLICADO] [SEC-005 CSRF] O purge exige body `{confirm:true}` sempre, mas a regra de confirmacao explicita so e atribuida a `dry_run=false`; falta definir o body exato para preview e se a validacao vale para logout, refresh e demais mutacoes autenticadas por cookie.
  Opcoes: a) exigir `confirm:false` em preview e `confirm:true` na execucao; b) permitir `confirm:false` ou omissao em preview, mas exigir o campo na execucao; c) exigir `confirm:true` nos dois modos.
  Sugestao: opcao b - deixa preview sem efeito destrutivo e mantém uma barreira explícita para a exclusao permanente.

- **E13** [APLICADO] [SEC-005 CSRF] A cobertura de frontend esta incompleta: `lib/auth.ts`, `AuthContext.tsx` e chamadas diretas como `updateDisplayName`/`getCurrentUser` nao usam o `fetchApi` descrito como responsavel pelo header automatico.
  Opcoes: a) migrar toda mutacao autenticada por cookie para `fetchApi`; b) manter chamadas diretas e exigir que cada uma implemente CSRF; c) aplicar CSRF somente ao purge.
  Sugestao: opcao a - reduz o risco de uma rota protegida ficar sem o mesmo controle por esquecimento.

## SEC-006 - JWT

- **E14** [APLICADO] [SEC-006 JWT] A SPEC adiciona `SUPABASE_JWT_ISSUER` e `SUPABASE_JWT_AUDIENCE`, mas nao define se sao obrigatorios, como o issuer e derivado do projeto atual, nem se um token local invalido ainda pode cair no fallback remoto.
  Opcoes: a) tornar secret, issuer e audience configuracoes obrigatorias em producao e rejeitar localmente sem fallback quando configuradas; b) derivar issuer/audience de `SUPABASE_URL` com defaults; c) manter fallback remoto para indisponibilidade de configuracao.
  Sugestao: opcao a - impede que ambientes diferentes aceitem tokens de outro projeto por configuracao implícita.

- **E15** [APLICADO] [SEC-006 JWT] Faltam valores de tolerancia temporal e regras para `iat` no futuro, `nbf`, audience em lista e diferenca entre erro de assinatura, expiracao e claim ausente.
  Opcoes: a) tolerancia de clock documentada, `iat` nao futuro alem da tolerancia, `nbf` validado quando presente e claims ausentes mapeados para `AUTH_JWT_CLAIMS_INVALID`; b) somente exigir os claims listados sem tolerancia; c) delegar toda a decisao ao comportamento padrao da biblioteca.
  Sugestao: opcao a - torna os testes deterministas e cobre tokens validamente assinados, mas temporalmente invalidos.

## SEC-007 - Logout

- **E16** [APLICADO] [SEC-007 LOGOUT] O endpoint precisa do `Request` para identificar `session_id`/`jti`, mas a assinatura documentada so recebe `Response` e usuario; tambem ha divergencia entre os status documentados (`200/401/503`) e os estados tratados no frontend (`409/500/503`).
  Opcoes: a) adicionar `Request` e definir `200` idempotente para sessao ja revogada, `401` para sessao ausente/invalida e `503` para dependencia indisponivel; b) retornar `409` para revogacao nao confirmada e manter `401` para qualquer sessao invalida; c) sempre retornar `204` apos apagar o cookie, mesmo sem persistir revogacao.
  Sugestao: opcao a - permite retry seguro e alinha o contrato do backend ao comportamento esperado do frontend.

## SEC-008 - I/O de IA

- **E17** [APLICADO] [SEC-008 IA] “Timeout explicito”, “polling controlado” e “limite” nao possuem valores nem matriz de estados terminais; o desenvolvedor teria de escolher tempos e comportamento para `PENDING`, `STARTED`, `SUCCESS`, `FAILURE` e `REVOKED`.
  Opcoes: a) definir timeout de validacao, timeout de enfileiramento, intervalo/backoff, numero maximo de consultas e estados terminais; b) usar defaults da biblioteca; c) deixar cada componente escolher seus valores.
  Sugestao: opcao a - transforma o criterio de concorrencia e a UX em testes reproduziveis.

- **E18** [APLICADO] [SEC-008 IA] A rota pode enfileirar a task e falhar ao registrar seu metadata/status no Redis, produzindo uma task fantasma; a SPEC nao define compensacao, idempotencia por requisicao nem a fonte de verdade do status.
  Opcoes: a) criar registro idempotente antes do enqueue e reconciliar estados; b) enfileirar primeiro e cancelar a task se o registro falhar; c) aceitar task sem metadata e retornar erro para o cliente.
  Sugestao: opcao a - evita duplicacao e permite recuperar falhas entre broker e Redis sem depender de cancelamento best-effort.

## Contratos e frontend

- **E19** [APLICADO] [CONTRATOS DE ERRO] A SPEC exige `detail.code` estavel, mas a implementacao atual e varios endpoints ainda retornam `detail` string; nao esta definido se erros de validacao FastAPI (`422`), `404` e erros de provedor tambem devem seguir o objeto padrao.
  Opcoes: a) normalizar todas as respostas, incluindo `422`, para `{detail:{code,message},request_id}`; b) padronizar apenas erros de dominio e manter `422` do FastAPI; c) manter strings e fazer o frontend mapear por status.
  Sugestao: opcao a - evita contratos mistos e permite testes por codigo sem expor detalhes internos.

- **E20** [APLICADO] [TELAS E RESPONSIVIDADE] A SPEC nomeia componentes novos, mas nao define as rotas/paginas que os montarao, o comportamento para usuario nao-manager, nem layout mobile/breakpoints e estados vazios da lista de usuarios, preview do purge e task de IA.
  Opcoes: a) especificar paginas existentes, regra de redirect/ocultacao, breakpoint mobile e estados vazio/loading/erro de cada componente; b) delegar montagem e responsividade aos padroes atuais sem novos criterios; c) implementar os componentes sem tela ate uma fase posterior.
  Sugestao: opcao a - fecha a superficie de aceite da UI e evita componentes corretos isoladamente, mas inacessiveis ou inconsistentes no fluxo real.
