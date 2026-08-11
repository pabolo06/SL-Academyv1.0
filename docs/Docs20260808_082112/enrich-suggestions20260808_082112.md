# Sugestoes de enriquecimento — Reenvio de convite pendente

Memoria persistente da analise da SPEC contra o PRD e os padroes atuais do repositorio.

## Decisoes aplicadas
E1 a; E2 a; E3 a; E4 b; E5 c; E6 b; E7 a; E8 a; E9 b; E10 a; E11 c; E12 b; E13 b; E14 a; E15 a; E16 a; E17 a; E18 a.

## Revalidacao posterior
- E12 mantido como opcao b em todos os trechos: `resend_rate_limit_exceeded` desabilita somente a linha originaria durante `Retry-After` valido.
- E9 mantido como opcao b: consulta GET manual, sem polling, retry automatico ou nova chamada a `generate_link`.
- Invariante adicional: `released` exige `auth_call_started_at IS NULL`; qualquer operacao com chamada Auth iniciada permanece `completed/ambiguous` e bloqueia nova chave ate reconciliacao segura.
- Maquina de estados revalidada: lease expirada libera somente reserva sem chamada Auth iniciada; reserva com chamada iniciada finaliza como `completed` com resolucao `ambiguous`.

- **E1** [APLICADO] [US-01 - Identificar convites pendentes] A SPEC exige acoes somente para `activation_status: "pending"`, mas o tipo atual permite status ausente/opcional e a UI existente trata qualquer valor diferente de `active` como pendente. Falta definir o comportamento para status ausente, nulo ou desconhecido.
  Opcoes: a) ocultar a acao para qualquer valor diferente de `pending`; b) tratar nulo/ausente como pendente; c) rejeitar a resposta da API como contrato invalido.
  Sugestao: opcao a - evita liberar uma operacao administrativa quando o estado autoritativo nao foi reconhecido.

- **E2** [APLICADO] [US-02/US-09 - Autorizacao e idempotencia] A chave de idempotencia esta descrita como unica por `(idempotency_key, endpoint)`, mas a SPEC nao define se `endpoint` inclui hospital, gestor e `user_id`. Sem esse escopo, a mesma chave pode reaproveitar uma resposta com link de outro usuario ou tenant.
  Opcoes: a) incluir hospital, gestor e alvo no namespace do endpoint; b) persistir uma assinatura do tenant/ator/alvo e retornar conflito quando ela divergir; c) manter a chave global por endpoint e aceitar a reutilizacao entre alvos.
  Sugestao: opcao a - segue o padrao de mutacoes escopadas existente e impede replay cross-tenant.

- **E3** [APLICADO] [US-03 - Reemitir convite manualmente] Falta especificar o payload exato de `generate_link` e a fonte autoritativa do e-mail do alvo. O perfil pode estar presente enquanto o usuario Auth esta ausente, excluido ou com e-mail divergente; tambem nao esta definido como cada resposta 400/404 do Auth sera mapeada.
  Opcoes: a) resolver o e-mail no Supabase Auth pelo `user_id` validado e enviar `type`, `email` e `options.redirect_to`; b) usar o e-mail retornado pela listagem de perfis; c) alterar o contrato para aceitar e-mail no corpo da requisicao.
  Sugestao: opcao a - evita confiar em dado enviado pelo cliente e alinha o reenvio ao usuario Auth correto; a SPEC deve definir os mapeamentos de usuario Auth inexistente, e-mail invalido e dependencia indisponivel.

- **E4** [APLICADO] [US-03/US-08 - Emissao e falhas] Nao ha timeout explicito para Redis, RPC, Supabase Auth e frontend, embora a feature precise distinguir falha antes da emissao de timeout ambiguo depois dela. Os padroes atuais usam `httpx` de 30 segundos no convite inicial e `fetchApi` de 15 segundos.
  Opcoes: a) reutilizar os timeouts atuais sem mudanca; b) definir orcamentos separados de conexao/leitura no backend e um timeout de cliente compatível, sem retry de Auth; c) transformar a emissao em operacao assincrona com consulta de status.
  Sugestao: opcao b - evita que o frontend desista antes do backend e deixa explicita a classificacao de timeout potencialmente emitido.

- **E5** [APLICADO] [US-04/US-08 - Convite mais recente sob concorrencia] A regra diz que somente o link mais recente e valido, mas nao define a ordem quando duas reservas para o mesmo alvo chamam o Auth simultaneamente. A ordem de clique, inicio, conclusao da reserva e resposta do Auth pode divergir.
  Opcoes: a) serializar a chamada ao Auth por `invited_user_id`; b) permitir paralelismo e considerar mais recente o ultimo Auth concluido; c) rejeitar uma segunda operacao enquanto houver reserva ativa para o mesmo alvo.
  Sugestao: opcao a - torna deterministica a ordem de emissao e simplifica o teste do link anterior/novo.

- **E6** [APLICADO] [US-05 - Validade global] A SPEC exige aplicar e verificar `auth.email.otp_expiry = 604800` no projeto remoto, mas nao define o artefato de evidencia, o responsavel pela aplicacao nem o bloqueio de deploy quando a configuracao remota divergir da referencia local.
  Opcoes: a) checklist/runbook de deploy com evidencia anexada; b) verificacao automatica no pipeline de deploy; c) checagem no startup da aplicacao e falha se o valor divergir.
  Sugestao: opcao a - registra uma operacao que depende de acesso administrativo ao Supabase sem acoplar o runtime a uma API de configuracao.

- **E7** [APLICADO] [US-06/US-07/US-08 - Cota e reservas abandonadas] Reservas ativas contam para a cota, mas a SPEC tambem diz que nao podem ser removidas pela limpeza. Se o processo cair depois da reserva, o alvo pode ficar bloqueado indefinidamente; falta definir lease, expiracao e recuperacao.
  Opcoes: a) lease de reserva com prazo e rotina que marca `released`; b) considerar reservas apenas durante 24 horas e depois ignora-las; c) manter reservas permanentes e exigir reconciliacao manual.
  Sugestao: opcao a - libera falhas de processo sem transformar uma emissao potencial em uma nova emissao automatica.

- **E8** [APLICADO] [US-07 - Janela deslizante] A regra nao fixa a fonte do relogio nem o limite exato da janela. E necessario decidir se um `completed_at` exatamente 24 horas atras ainda conta e se o timestamp vem do banco ou da aplicacao.
  Opcoes: a) usar `now()` do banco e intervalo semiaberto `completed_at > now() - interval '24 hours'`; b) usar o relogio do backend; c) usar intervalo fechado e incluir o instante limite.
  Sugestao: opcao a - evita divergencia entre instancias e deixa o comportamento de fronteira testavel.

- **E9** [APLICADO] [US-08/US-09 - Idempotencia apos emissao ambigua] A SPEC manda marcar `completed` e retornar `503` quando o Auth pode ter emitido, mas o servico atual remove o registro de idempotencia quando o handler gera excecao. Falta definir o que uma repeticao com a mesma chave ou uma nova chave pode fazer depois desse `503`.
  Opcoes: a) persistir uma resposta terminal de emissao ambigua e repetir o mesmo `503` para a mesma chave, bloqueando nova emissao ate reconciliacao; b) criar endpoint de consulta/reconciliacao; c) permitir nova chave e nova emissao.
  Sugestao: opcao a - evita duplicar links quando a emissao externa ja pode ter ocorrido; exige documentar como a operacao sera reconciliada.

- **E10** [APLICADO] [US-09 - Ordem entre idempotencia e limite Redis] O fluxo atual aplica o limite de 30/h antes de reivindicar a idempotencia. Assim, um retry legitimo com a mesma chave pode consumir o limite ou receber `429` em vez de reutilizar a resposta concluida.
  Opcoes: a) reivindicar/reproduzir idempotencia antes do limite Redis; b) manter o limite primeiro, mas nao incrementar nem rejeitar chaves ja concluidas ou em processamento; c) aceitar que retries contem como novas tentativas do limite.
  Sugestao: opcao a - preserva a semantica de retry da mesma operacao e evita efeitos secundarios em replay.

- **E11** [APLICADO] [US-09 - Limite transversal] A SPEC chama o limite de 30 reenvios por hora, mas nao define o que consome uma unidade: toda tentativa, reserva aceita, emissao concluida ou apenas operacao nao idempotente. Tambem falta definir se uma reserva liberada devolve a unidade.
  Opcoes: a) contar cada nova operacao aceita pela idempotencia; b) contar somente `completed`; c) contar cada chamada ao Auth e nao devolver a unidade em falha ambigua.
  Sugestao: opcao c - protege o servico externo contra abuso e trata falha ambigua como tentativa que pode ter produzido efeito.

- **E12** [APLICADO] [US-09 - Respostas 429] Ha conflito entre a regra geral de desabilitar a acao ate `Retry-After` e a regra especifica de manter a linha sem cooldown para `resend_rate_limit_exceeded`. Como o limite transversal afeta todos os usuarios do gestor, falta definir o estado visual de todas as linhas afetadas.
  Opcoes: a) desabilitar todas as acoes de reenvio do gestor ate o `Retry-After`; b) desabilitar somente a linha clicada; c) manter as acoes habilitadas e exibir apenas a mensagem.
  Sugestao: opcao a - representa corretamente que o limite e compartilhado pelo gestor, nao pelo convidado.

- **E13** [APLICADO] [US-09 - Cooldown no frontend] Nao esta definido se o cooldown de cota sobrevive a recarga da pagina, troca de aba, paginacao, desmontagem do componente ou diferenca entre o relogio local e o servidor. Tambem falta o comportamento para `Retry-After` ausente, invalido ou nao inteiro.
  Opcoes: a) estado apenas da aba e nova tentativa server-authoritative apos recarga; b) persistir cooldown em `sessionStorage` por hospital/usuario; c) criar endpoint de consulta de cota e revalidar ao carregar a lista.
  Sugestao: opcao a - evita tratar um contador local como fonte de verdade e mantem a cota fora da API publica.

- **E14** [APLICADO] [US-09 - Contrato de erros] A SPEC exige `quota_exceeded`, `resend_rate_limit_exceeded`, `user_already_active` e `dependency_unavailable`, mas o `error_handler.py` atual permite apenas `RATE_LIMITED` para 429 e um conjunto fechado diferente para 409/503. Sem alterar esse allowlist, os codigos chegam normalizados e o frontend nao consegue distinguir os estados.
  Opcoes: a) ampliar o allowlist por status e cobrir os codigos em testes de contrato; b) mapear os novos estados para os codigos genericos existentes; c) criar um formato de erro fora do `error_handler`.
  Sugestao: opcao a - preserva a centralizacao existente e torna o contrato descrito na SPEC observavel.

- **E15** [APLICADO] [US-09 - Textos e design dos estados] A SPEC diz para seguir cores semanticas existentes e mostrar mensagens distintas, mas nao fixa labels, tooltip/nome acessivel, mensagens de loading, sucesso, copia, cota, ativacao concorrente, erro operacional ou falha de copia. O modal atual ainda informa validade de 24 horas.
  Opcoes: a) definir uma tabela de copy e tokens por estado; b) reutilizar mensagens genericas existentes, alterando apenas `24h` para `7 dias`; c) deixar a implementacao escolher os textos mantendo apenas o significado.
  Sugestao: opcao a - elimina variacoes de copy e permite testar os estados sem acoplamento a texto inventado.

- **E16** [APLICADO] [US-03/US-09 - Responsividade e link longo] A plataforma e responsiva, mas nao ha comportamento definido para o link longo no modal, especialmente em mobile. O componente atual usa `truncate`, enquanto a SPEC exige copia integral e nao define quebra, rolagem, foco ou breakpoints.
  Opcoes: a) campo somente leitura com quebra/rolagem horizontal e botao de copia sempre visivel; b) textarea multilinha com selecao integral; c) abrir uma pagina separada para compartilhar o link.
  Sugestao: opcao a - preserva o modal existente e evita overflow sem alterar o fluxo.

- **E17** [APLICADO] [US-08 - Maquina de estados da operacao] As constraints descritas permitem que um registro `released` mantenha `completed_at` preenchido e nao especificam transicoes validas, idempotencia de `complete/release` ou o que ocorre quando as duas RPCs chegam concorrentemente.
  Opcoes: a) impor invariantes completas no banco e transicoes unidirecionais com no-op idempotente; b) validar estados apenas no servico Python; c) permitir transicoes repetidas e resolver pela ordem da ultima chamada.
  Sugestao: opcao a - torna a integridade independente do chamador e evita contar/liberar a mesma reserva duas vezes.

- **E18** [APLICADO] [US-02/US-08 - Auditoria] A SPEC menciona sucesso e "negacoes relevantes", mas nao enumera quais resultados geram evento, quais `event_type/result_category` devem ser usados nem o comportamento se a auditoria falhar antes ou depois da finalizacao da reserva.
  Opcoes: a) matriz explicita de eventos para sucesso, 404, 409, 429, 403 e 503, com auditoria best-effort; b) auditar somente sucesso e falhas de seguranca; c) tornar auditoria obrigatoria e falhar a operacao quando nao persistir.
  Sugestao: opcao a - fornece rastreabilidade sem deixar a disponibilidade do fluxo depender de eventos de baixo valor.
