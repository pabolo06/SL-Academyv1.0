# Sugestoes de enriquecimento da SPEC

Projeto: Usabilidade operacional para medicos e gestores
SPEC analisada: SPEC20260718_205328.md
Referencias: PRD20260718_205328.md e stories-requisitos20260718_205328.md

## Cockpit e entrada gerencial

- **E1** [APLICADO] [COCKPIT - ACESSO E PERMISSOES] Definir o comportamento de cada perfil ao acessar `/manager/dashboard` ou `/manager/cockpit`: gestor autenticado, medico autenticado, usuario sem sessao e usuario com role incompatível diferente de medico.
  Opcoes: a) medico recebe tela 403; b) medico e redirecionado para `/dashboard` e demais perfis recebem 403; c) todos os perfis incompatíveis sao redirecionados para suas homes.
  Sugestao: opcao b - preserva a distinção entre falha de autorizacao da API e navegacao adequada para o perfil conhecido.

- **E2** [APLICADO] [COCKPIT - FILTROS] Especificar os valores validos e a interface de cada filtro (`risk_level`, `team_id`, `track_id`, `doubt_status`, `has_schedule_exposure`), incluindo o tratamento de UUID inexistente, booleano invalido, query repetida e combinacao sem resultados.
  Opcoes: a) filtros tipados por selects e valores invalidos retornam 422; b) filtros livres com valores invalidos ignorados; c) filtros invalidos retornam 400.
  Sugestao: opcao a, com refinamento aprovado - a API usa `high|medium|low`; a UI apresenta `Alto`, `Médio` e `Baixo`, mantendo o contrato transportavel e verificavel.

- **E3** [APLICADO] [COCKPIT - DADOS PARCIAIS] Definir quais blocos podem ficar parciais, se `partial_data_reason` deve ser sempre exibido, a mensagem de aviso e se a equipe continua acionavel quando uma fonte falha.
  Opcoes: a) HTTP 200 com aviso por equipe e acoes disponiveis; b) item omitido ate todos os dados carregarem; c) erro geral da fila.
  Sugestao: opcao a - corresponde ao requisito de degradacao parcial e evita ocultar risco conhecido.

- **E4** [APLICADO] [COCKPIT - INTERVENCAO E ACOES] Definir limite de `title`, conjunto fechado de `risk_factor_type`, comportamento quando a acao retornada nao tem destino valido e copy de validacao, sucesso, conflito e erro de rede da intervencao.
  Opcoes: a) limites e tipos definidos no schema Pydantic, com erro recuperavel no dialog; b) texto e tipos livres; c) bloquear qualquer acao sem destino conhecido.
  Sugestao: opcao a - alinha validacao backend/frontend e impede dados inconsistentes no historico operacional.

- **E5** [APLICADO] [COCKPIT - RESPONSIVIDADE] Definir a composicao em telas estreitas: ordem entre filtros, fila e acoes; comportamento da tabela/card; breakpoint critico; e se filtros permanecem acessiveis durante a rolagem.
  Opcoes: a) cards empilhados, filtros recolhiveis e acoes no fim de cada card; b) tabela com rolagem horizontal; c) ocultar filtros secundarios no mobile.
  Sugestao: opcao a - mantém a fila acionavel sem exigir rolagem horizontal.

- **E6** [APLICADO] [COCKPIT - PAGINACAO E OPERACAO] Definir tamanho maximo da fila, estrategia de paginacao e timeout esperado para a consulta consolidada do cockpit, alem do comportamento de refresh concorrente.
  Opcoes: a) cursor com 50 equipes e refresh aborta a requisicao anterior; b) offset com 20 itens; c) lista completa limitada por um teto fixo.
  Sugestao: opcao a - evita duplicacao ou salto de itens quando a fila muda e escala melhor por hospital.

## Campanhas obrigatorias

- **E7** [APLICADO] [CAMPANHA - CICLO DE VIDA] A SPEC exibe `archived`, mas nao define endpoint nem transicoes. Definir se e possivel arquivar draft/active, se arquivada pode ser reativada ou editada, e como ficam atribuicoes vigentes e pendencias ao arquivar.
  Opcoes: a) arquivar apenas active, encerra atribuicoes e nao permite reativacao; b) arquivar draft e active, preservando atribuicoes ate encerramento manual; c) nao implementar `archived` nesta entrega.
  Sugestao: opcao a, com refinamento aprovado - arquivar `draft` ou `active`, encerrar atribuicoes somente quando `active`, manter `archived` terminal e permitir nova campanha corrente depois.

- **E8** [APLICADO] [CAMPANHA - UNICIDADE] Definir se uma trilha pode ter varias campanhas `draft` simultaneas, como escolher a campanha existente ao abrir a pagina por `trackId` e qual conflito ocorre ao criar quando ja existe campanha ativa.
  Opcoes: a) uma unica campanha por trilha em qualquer estado; b) varios drafts, mas no maximo uma active; c) permitir varias active com prioridade temporal.
  Sugestao: consolidacao aprovada - no maximo uma campanha corrente (`draft|active`) por trilha via indice unico parcial; historico `archived` pode coexistir e o hook cria novo `draft` quando so houver arquivadas.

- **E9** [APLICADO] [CAMPANHA - PRAZOS] Definir limites para datas: prazo anterior a `activated_at`, prazo no passado, prazo igual ao dia de ativacao, alteracao para data anterior ao prazo atual e validade de prazo no draft.
  Opcoes: a) exigir prazo >= data de ativacao/data atual conforme o estado; b) aceitar qualquer DATE e sinalizar vencimento; c) permitir passado apenas para corrigir uma campanha ativa.
  Sugestao: opcao a - evita ativacoes retroativas e torna a fila previsivel.

- **E10** [APLICADO] [CAMPANHA - COMPOSICAO DE ESCOPO] Definir se equipes e setores no mesmo payload formam uniao inclusiva, como deduplicar medico presente por varias equipes/setor e qual associacao conta para entrada/saida.
  Opcoes: a) uniao de equipe, setor e `include`, com uma atribuicao vigente por medico; b) equipe e setor sao alternativas mutuamente exclusivas; c) setor prevalece sobre equipe.
  Sugestao: opcao a - corresponde ao payload existente e evita duplicar prazo ou pendencia do mesmo medico.

- **E11** [APLICADO] [CAMPANHA - ESCOPO VAZIO] Definir o que ocorre ao substituir o escopo de uma campanha `active` por listas vazias ou somente exclusoes: permitido com encerramento das atribuicoes, rejeitado com 422, ou arquivamento obrigatório.
  Opcoes: a) permitir e encerrar atribuicoes vigentes sem alterar status; b) rejeitar e exigir ao menos uma fonte positiva; c) arquivar automaticamente.
  Sugestao: opcao b - mantém a regra de campanha ativa com abrangencia operacional e evita uma active sem destinatarios por acidente.

- **E12** [APLICADO] [CAMPANHA - OVERRIDES] Especificar o efeito imediato de trocar/remover `include` ou `exclude` em campanha ativa: entrada, saida, retorno, recalculo de prazo, preservacao de conclusao e auditoria.
  Opcoes: a) tratar a mudanca como evento de abrangencia no instante da mutacao; b) aplicar somente a novos eventos de equipe/setor; c) permitir overrides apenas em draft.
  Sugestao: opcao a - mantém a configuracao corrente coerente com as atribuicoes vigentes.

- **E13** [APLICADO] [CAMPANHA - EVENTOS TEMPORAIS] Definir o ponto exato de integracao da reconciliacao com `TeamService`, a origem do timestamp do evento, o tratamento de eventos retroativos/fora de ordem e o desempate de eventos com o mesmo timestamp.
  Opcoes: a) somente mutacoes futuras do `TeamService`, timestamp do banco e UUID como desempate; b) reprocessar todo historico a cada alteracao; c) rejeitar eventos retroativos e com timestamp duplicado.
  Sugestao: opcao a - limita o escopo operacional e mantém processamento deterministico sem reescrever historico.

- **E14** [APLICADO] [CAMPANHA - ELEGIBILIDADE] Definir como ficam atribuicoes quando medico, equipe ou setor e desativado/excluido, quando o role muda de `doctor`, ou quando uma associacao deixa de estar ativa sem evento normal de saida.
  Opcoes: a) encerrar atribuicao na proxima reconciliacao e impedir novas entradas; b) manter atribuicao ate evento explicito; c) arquivar campanha inteira.
  Sugestao: opcao a - evita pendencias para perfis que deixaram de ser elegiveis e preserva o historico.

- **E15** [APLICADO] [CAMPANHA - INGRESSANTE TARDIO] Fixar as fronteiras da formula: entrada no proprio dia do prazo original, entrada no dia seguinte, `original_due_date` anterior a `activated_at` e entrada antes da ativacao.
  Opcoes: a) somente entrada com `entered_scope_at::date > original_due_date` e prazo original deve ser >= data de ativacao; b) considerar >= como tardio; c) rejeitar qualquer campanha com prazo no mesmo dia da ativacao.
  Sugestao: opcao a - implementa literalmente “depois do prazo” e torna a formula valida para duracao zero.

- **E16** [APLICADO] [CAMPANHA - CONCLUSAO] Definir a fonte e o momento do `lesson_marker`, como a UI registra aula sem pos-teste, o que aparece apos pos-teste reprovado, e o comportamento de trilha sem aulas ou aula removida depois da atribuicao.
  Opcoes: a) marcador via endpoint de conclusao, reprovaçao mantém pendencia e trilha sem aula retorna vazio; b) concluir ao abrir a aula; c) permitir marcador mesmo com pos-teste.
  Sugestao: opcao a - preserva a exigencia de evidencia e evita concluir sem acao efetiva.

- **E17** [APLICADO] [CAMPANHA - AUDITORIA] Definir se a troca de escopo gera um evento por mutacao ou por atribuicao criada/encerrada, os tipos finais dos eventos, os campos `old_value/new_value` e o limite de quantidade de eventos numa operacao em lote.
  Opcoes: a) um evento de configuracao mais eventos individuais somente para atribuicoes efetivamente alteradas; b) um evento por medico sempre; c) somente um evento agregado.
  Sugestao: opcao a - permite auditar a decisao e o efeito sem gerar volume desnecessario para itens inalterados.

- **E18** [APLICADO] [CAMPANHA - LIMITES E LISTAGENS] Definir limite de equipes, setores e overrides por request, tamanho maximo de payload, paginacao de `GET /mandatory-campaigns` e limite/ordem dos itens no resumo de atribuicoes.
  Opcoes: a) arrays limitados e listagens com cursor; b) arrays sem limite pratico e offset; c) somente uma equipe/setor por campanha.
  Sugestao: opcao a - protege a API e permite hospitais com muitos destinatarios.

- **E19** [APLICADO] [CAMPANHA - PERMISSOES] Definir se `admin` ou gestores sem funcao de gestor hospitalar podem criar/alterar campanhas, e se existe escopo adicional por hospital/focal point alem de `require_role("manager")`.
  Opcoes: a) somente `manager` do proprio hospital; b) `manager` e `admin` com escopos distintos; c) qualquer usuario administrativo autenticado.
  Sugestao: opcao a - é a regra mais restritiva e coerente com os contratos atuais.

- **E20** [APLICADO] [CAMPANHA - UI E COPY] Definir labels finais, mensagens de sucesso/erro/422/409, skeleton do formulario e resumo, estado vazio de equipes/setores/medicos e comportamento mobile para selecoes extensas e overrides.
  Opcoes: a) formulario em etapas com resumo persistente e selecoes pesquisaveis; b) formulario unico com listas completas; c) bloquear configuracao em mobile.
  Sugestao: opcao a - reduz erro de ativacao e mantém o fluxo utilizavel em telas menores.

## Home medica

- **E21** [APLICADO] [HOME - JANELA DE ESCALA] Definir se “proxima escala” considera somente a semana corrente retornada por `/my-shifts`, uma janela futura configuravel ou qualquer escala publicada futura. Especificar o que ocorre quando a semana atual esta vazia e a proxima semana possui escala.
  Opcoes: a) qualquer escala futura, com endpoint aditivo consultando janela suficiente; b) somente semana corrente; c) semana corrente e, se vazia, proxima semana.
  Sugestao: opcao a - corresponde a “proxima” sem criar falso estado vazio no fim da semana.

- **E22** [APLICADO] [HOME - INICIO DOS TURNOS] Definir a tabela/configuracao que fornece o horario inicial de cada turno, timezone hospitalar/backend, comportamento quando o horario estiver ausente e regra exata para turno iniciado no instante limite.
  Opcoes: a) mapa canonico existente, timezone do hospital e turno sem horario nunca e excluido por horario; b) timezone UTC e horarios fixos na feature; c) excluir somente por `slot_date`.
  Sugestao: opcao a - reutiliza o dominio existente sem introduzir configuracao duplicada.

- **E23** [APLICADO] [HOME - PRIVACIDADE DE EQUIPES] O contrato atual de `/api/teams/my-team` retorna `members` e `today_slots` de terceiros, enquanto PRD/SPEC dizem que a home nao deve exibi-los. Decidir entre endpoint/response reduzido ou descarte apenas no adaptador/frontend.
  Opcoes: a) criar contrato resumido sem membros/escalas de terceiros; b) manter resposta atual e remover os campos no adaptador; c) manter e exibir somente contagens.
  Sugestao: opcao a - reduz exposição e custo de payload na jornada médica.

- **E24** [APLICADO] [HOME - DUVIDAS] Definir desempate quando duas duvidas possuem o mesmo `created_at`, limite/paginacao da consulta e copy de estado vazio, erro e acesso ao historico.
  Opcoes: a) ordenar por `created_at DESC, id DESC`, limitar a uma pagina e manter link para `/doubts`; b) carregar todas e desempatar no cliente; c) escolher a primeira retornada.
  Sugestao: opcao a - garante resultado deterministico e evita carregar historico desnecessario.

- **E25** [APLICADO] [HOME - SELECAO DE AULA] Definir o desempate final quando prazo e `activated_at` tambem empatarem, e os estados para campanha elegivel sem aulas, aulas todas concluidas, curso removido e atribuicao encerrada durante a consulta.
  Opcoes: a) desempatar por `campaign_id`/`lesson_id` e retornar `{lesson:null}` nos demais casos; b) retornar erro 409 em qualquer empate; c) escolher a ordem do banco.
  Sugestao: opcao a - garante determinismo total e estado vazio recuperavel.

- **E26** [APLICADO] [HOME - ESTADOS E RECUPERACAO] Especificar skeleton por bloco, timeout, texto de erro e acao de retry para cada consulta, além do comportamento se a sessao expirar enquanto alguns blocos ja carregaram.
  Opcoes: a) retry por bloco, 401 global para login e demais blocos preservados; b) erro global da home; c) retry automatico sem acao visivel.
  Sugestao: opcao a - preserva a degradacao graciosa já prevista e torna a falha observável.

- **E27** [APLICADO] [HOME - LAYOUT RESPONSIVO] Definir hierarquia e ordem dos blocos no desktop/mobile, breakpoint critico, largura minima de cards e posicionamento persistente do acesso de troca de plantao.
  Opcoes: a) proxima aula primeiro, escala/equipes em seguida, duvida e troca no final; b) grade livre por viewport; c) troca fixa em barra inferior mobile.
  Sugestao: opcao a - mantém a proxima ação educacional como foco e uma ordem previsivel.

## Contratos, seguranca e operacao

- **E28** [APLICADO] [SEGURANCA - RLS DE CONCLUSAO] O PRD afirma em um trecho que medico pode inserir sua propria conclusao via policy, mas em outro exige RPC exclusiva para `service_role`; a SPEC adota RPC-only. Confirmar qual regra prevalece e atualizar o PRD/SPEC para eliminar a contradicao.
  Opcoes: a) RPC-only, sem INSERT direto de `authenticated`; b) INSERT RLS apenas para a propria linha; c) aceitar ambos com a mesma validacao.
  Sugestao: opcao a - reduz a superficie de escrita e é coerente com a matriz RLS e a secao de RPCs da SPEC.

- **E29** [APLICADO] [CONTRATOS - MODELOS DE TRILHA] O PRD inicialmente cita atualizar `models/tracks.py` e `routes/tracks.py` com metadados de campanha, enquanto a SPEC determina contratos dedicados em `mandatory_campaigns.py`. Decidir se os campos de campanha ficam exclusivamente nos contratos novos.
  Opcoes: a) somente contratos dedicados; b) campos opcionais também em `Track`; c) duplicar os dois formatos.
  Sugestao: opcao a - preserva compatibilidade e evita duas fontes de verdade.

- **E30** [APLICADO] [CONTRATOS - CACHE] Definir chaves, TTL, escopo e invalidação exatos para campanha, proxima aula, cockpit e home após conclusão, troca de prazo, escopo e evento de equipe; esclarecer se a leitura médica é por `doctor_id` além de `hospital_id`.
  Opcoes: a) chaves por hospital + usuario/contexto, invalidacao pós-transacao; b) somente chaves por hospital; c) sem cache nesta feature.
  Sugestao: opcao a - evita vazamento e dados obsoletos entre medicos do mesmo hospital.

- **E31** [APLICADO] [OPERACAO - LIMITES E TIMEOUTS] A SPEC remete a rate limit existente, mas nao informa valores, timeout de API/RPC, politica de retry e resposta visual quando o limite ou timeout ocorre.
  Opcoes: a) reutilizar valores atuais documentados e exibir erro 429/timeout recuperavel; b) definir limites novos por endpoint; c) sem retry e sem mensagem especifica.
  Sugestao: opcao a - mantém a política existente e deixa o comportamento operacional testável.

- **E32** [APLICADO] [AUTENTICACAO - NOME DO COOKIE] A SPEC e o codigo atual usam `sl_academy_session`, enquanto o `AGENTS.md` descreve `oslo_session`. Confirmar o nome oficial, incluindo variaveis de ambiente, logout, middleware frontend e testes, antes de implementar novos fluxos.
  Opcoes: a) manter `sl_academy_session`; b) migrar para `oslo_session` com compatibilidade temporaria; c) aceitar ambos permanentemente.
  Sugestao: opcao a - é o nome efetivamente usado pelo backend e reduz mudança fora do escopo.
