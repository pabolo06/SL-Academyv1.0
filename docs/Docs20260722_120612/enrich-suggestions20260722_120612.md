# Sugestões de enriquecimento da SPEC

Status possíveis: PENDENTE, APLICADO, REJEITADO.

## Acesso e contexto

- **E1** [APLICADO] [US-01 Acesso] Definir o comportamento exato para usuário sem sessão e para usuário autenticado sem `role = manager` ao acessar a URL diretamente: redirect para login, tela de acesso negado ou resposta HTTP consumida por uma tela global.
  Opções: a) reutilizar exatamente o redirect/tela global existente para 401 e a tela global de acesso negado para 403; b) criar uma tela específica de Resultados do PA; c) retornar somente 401/403 sem tela adicional.
  Sugestão: opção a - mantém a consistência do fluxo de autenticação já existente e evita criar um contrato visual paralelo.

- **E2** [APLICADO] [US-02 Contexto] Especificar como os estados `draft`, `active` e `archived` de `mandatory_track_campaigns` são mapeados para `is_active`, `has_history` e `has_t0` no endpoint novo de campanhas, inclusive se campanha `draft` pode aparecer.
  Opções: a) listar somente `active` por padrão e `archived` apenas com histórico/T0; nunca listar `draft`; b) listar `draft` como inativa e somente leitura; c) retornar também `status` no contrato e tratar cada estado explicitamente.
  Sugestão: opção c - o código existente possui estados explícitos e `is_active` sozinho perde a diferença entre campanha em configuração e campanha arquivada.

- **E3** [APLICADO] [US-02 Contexto] Definir a origem do nome exibido da campanha: a tabela existente usa `track_title` e não possui um campo `name` conforme o response `GET /campaigns`.
  Opções: a) usar o título da trilha como `name`; b) retornar `track_title` no contrato e deixar a UI rotular a campanha; c) criar uma regra nova de nome da campanha.
  Sugestão: opção b - alinha o contrato ao schema existente e evita ocultar que a campanha é vinculada a uma trilha.

- **E4** [APLICADO] [US-02 Contexto] Resolver a ausência de `campaign_id` no lançamento operacional: a SPEC permite analisar o mesmo setor/convênio com campanhas diferentes, mas não define quais competências pertencem a cada campanha nem como `has_history` é calculado por campanha.
  Opções: a) os lançamentos são reutilizáveis por qualquer campanha selecionada para o mesmo hospital/setor/convênio, e a campanha só define T0/elegibilidade; b) a análise só aceita competências criadas durante a vigência da campanha; c) adicionar vínculo campanha-lançamento, contrariando a regra atual de não persistir `campaign_id`.
  Sugestão: opção a - preserva a regra estrutural aprovada, mas exige declarar que o histórico operacional é compartilhado e que `has_history` não é uma propriedade exclusiva da campanha.

- **E5** [APLICADO] [US-02/US-17 Contexto inativo] Definir o comportamento do `GET /analysis` quando campanha, setor ou convênio estiver inativo/arquivado: quais dados continuam disponíveis e se comparação, gráficos e T0 são exibidos em modo somente leitura.
  Opções: a) retornar a análise histórica completa, sem mutações, com `comparison.state = inactive_context` somente quando a comparação não puder ser usada; b) bloquear o endpoint de análise e deixar apenas histórico e T0 consultáveis; c) retornar 409 para contexto inativo.
  Sugestão: opção a - é a única que atende simultaneamente à consulta histórica do contexto e à preservação do painel sem permitir novas operações.

- **E6** [APLICADO] [US-02 Contexto] Determinar a precedência de `selection_source` quando um setor for elegível simultaneamente por `effective_scope` e `explicit_inclusion`.
  Opções: a) precedência fixa `effective_scope` > `explicit_inclusion`; b) trocar o campo por `selection_sources: string[]`; c) retornar somente `eligible: true`, removendo a origem.
  Sugestão: opção b - não descarta informação e evita uma escolha arbitrária quando ambas as fontes são verdadeiras.

## Convênios, lançamentos e histórico

- **E7** [APLICADO] [US-04/US-05 Convênios] Definir limites máximos e normalização de `display_name` e `reason`, incluindo o que ocorre com Unicode, espaços internos, quebras de linha e texto muito longo.
  Opções: a) limites explícitos de 120 caracteres para nome e 1.000 para justificativa, preservando o texto de exibição após `btrim`; b) limites de 255 e 2.000; c) aceitar apenas o limite técnico do banco.
  Sugestão: opção a - fornece limite previsível para banco, UI e auditoria, sem permitir justificativas desproporcionais.

- **E8** [APLICADO] [US-04/US-05 Copy] Fixar labels, botões, mensagens de sucesso, erros de duplicidade, confirmação e falhas de status em português brasileiro; hoje a SPEC define estados, mas não o copy operacional dos formulários e diálogos.
  Opções: a) adicionar uma tabela de copy canônico na SPEC; b) reutilizar mensagens genéricas do sistema; c) deixar a implementação definir os textos.
  Sugestão: opção a - reduz divergência entre telas e permite testar mensagens sem depender de decisões de implementação.

- **E9** [APLICADO] [US-06/US-07 Lançamento] Definir limite superior dos seis contadores e o tratamento de overflow, já que `integer` impõe o teto técnico do PostgreSQL, mas a SPEC só declara `>= 0`.
  Opções: a) aceitar até o limite de `integer` e retornar validação antes do banco; b) definir limite de negócio menor por campo; c) trocar persistência e contrato para `bigint`.
  Sugestão: opção a - preserva o schema aprovado e evita que o limite fique dependente de erro bruto do banco.

- **E10** [APLICADO] [US-06/US-07 Erros] Padronizar o contrato de erro para validações de contadores, competência, escopo, duplicidade e convênio inativo. A SPEC declara `{ "detail": "mensagem" }`, enquanto o cliente e serviços atuais também aceitam `detail` como objeto com `code` e `message`.
  Opções: a) manter somente string em `detail`; b) usar `{ "detail": { "code": "...", "message": "..." } }`; c) manter ambos, mas definir códigos obrigatórios para erros de domínio.
  Sugestão: opção c - preserva compatibilidade com o cliente atual e permite a UI diferenciar relações violadas, conflito e estado inativo sem interpretar texto.

- **E11** [APLICADO] [US-03/US-11 Histórico] Definir paginação e limites para `entries`, `history`, `campaigns`, `sectors` e `insurance-plans`; todos os responses atuais retornam `items` sem cursor, limite ou ordem completa para grandes volumes.
  Opções: a) cursor opaco com página padrão 20 e máximo 50, seguindo `MandatoryCampaignListResponse`; b) offset com limite máximo; c) sem paginação no MVP, com teto fixo e erro ao exceder.
  Sugestão: opção a - coincide com o padrão já implementado e evita custo e inconsistência de offset em histórico append-only.

- **E12** [APLICADO] [US-03/US-11 Histórico] Especificar como versões `void` aparecem em listagem operacional e histórico, e como filtros sem `status` se comportam quando a cadeia terminou anulada.
  Opções: a) `entries` retorna somente ativos por padrão e `history` sempre retorna a cadeia completa; b) ambos escondem `void` por padrão; c) ambos retornam `void` por padrão.
  Sugestão: opção a - separa consulta operacional da auditoria histórica e mantém explícita a cadeia anulada.

- **E13** [APLICADO] [US-03/US-11 Autor] Definir a representação de `created_by`/autor no contrato funcional, pois a SPEC retorna UUID bruto, enquanto o PRD menciona ator em formato apropriado para exibição.
  Opções: a) retornar somente UUID; b) retornar UUID e nome de exibição sanitizado; c) retornar um identificador de auditoria não identificável.
  Sugestão: opção b - permite auditoria útil ao gestor sem expor email ou metadados técnicos não necessários.

- **E14** [APLICADO] [US-08/US-09/US-10 Integridade] Garantir no banco que `previous_version_id` e `current_version_id` apontem para a mesma `entry_id`, não apenas para o mesmo `hospital_id`; as FKs compostas descritas hoje só amarram o tenant.
  Opções: a) FKs compostas incluindo `entry_id`; b) trigger transacional que valide a mesma entrada e a versão imediatamente anterior; c) validação somente no serviço Python.
  Sugestão: opção a - transforma a invariável em constraint estrutural e mantém a proteção mesmo fora do caminho HTTP.

- **E15** [APLICADO] [US-08/US-09/US-10 Integridade] Formalizar combinações válidas entre `version_type`, `status`, `reason` e `current_version_id`, incluindo a regra de que somente `void` pode ter `status = void`, somente versões ativas podem ser apontadas e `initial` não pode ter motivo.
  Opções: a) CHECK constraints mais trigger para a transição; b) somente trigger/RPC; c) somente validação Pydantic.
  Sugestão: opção a - cobre invariantes locais no banco e deixa a RPC tratar apenas a transição concorrente.

- **E16** [APLICADO] [US-08/US-09/US-10 Auditoria] Definir quem calcula e assina `old_value`, `new_value` e o HMAC da auditoria, e quais campos a RPC pode receber sem confiar no cliente.
  Opções: a) rota/serviço calcula e assina, RPC recalcula o estado anterior e valida a assinatura; b) RPC calcula valores e assina dentro da transação; c) RPC aceita payload de auditoria já assinado pelo serviço sem recomputar valores.
  Sugestão: opção b - mantém a cadeia e a auditoria no mesmo limite transacional e reduz a superfície de dados de auditoria adulteráveis.

## T0 e análise

- **E17** [APLICADO] [US-12 T0] Definir o tratamento de eventos efetivos atrasados, retroativos ou com o mesmo timestamp: conclusão com `completed_at` antigo, atribuição backdated e duas alterações que cruzam 70% simultaneamente.
  Opções: a) ordenar por `(effective_at, event_id)` e fixar pelo primeiro evento processado nessa ordem; b) rejeitar eventos retroativos após o T0; c) usar a ordem de commit e documentar que `effective_at` só informa o retrato.
  Sugestão: opção a - torna o primeiro marco determinístico, inclusive sob concorrência, sem reescrever um T0 já fixado.

- **E18** [APLICADO] [US-12 T0] Definir se a fixação do T0 gera evento de auditoria próprio e como representar o ator, já que o snapshot `pa_campaign_sector_t0` não possui `created_by`, enquanto a regra geral fala em auditoria das quatro tabelas.
  Opções: a) auditar a fixação com o ator do evento de origem e incluir `source_event_id`; b) adicionar `created_by` ao snapshot e também auditar; c) não criar auditoria separada, usando apenas `fixed_at` e os valores do snapshot.
  Sugestão: opção a - preserva o snapshot escalar e liga a fixação ao evento efetivo que a produziu.

- **E19** [APLICADO] [US-14 Janela] Definir a fórmula temporal exata para montar as janelas e considerar a janela posterior encerrada, usando o timezone do hospital. Também falta explicitar a ordem de `monthly` e se o mês que contém `t0.effective_at` aparece para visualização ou é removido completamente.
  Opções: a) usar meses-calendário completos imediatamente anteriores/posteriores ao mês do T0, ordenar `monthly` crescente e omitir o mês do T0; b) manter o mês do T0 em `monthly` como `excluded`; c) usar intervalos de 30/60/90 dias corridos.
  Sugestão: opção b - mantém a fronteira visual e deixa auditável por que o mês do evento não entra nos cálculos, sem ratear competência.

- **E20** [APLICADO] [US-15 Análise] Diferenciar competência ausente de competência com última versão `void`: o response admite `availability = missing|void`, mas `pending_competences` e `window_incomplete` só descrevem pendências de forma genérica.
  Opções: a) listar ambas em `pending_competences` e adicionar `void_competences`; b) tratar `void` como dado disponível com contadores nulos; c) retornar estado separado `window_voided`.
  Sugestão: opção a - conserva a distinção entre ausência de lançamento e anulação intencional sem liberar comparação.

- **E21** [APLICADO] [US-13/US-14 Precisão] Definir escala e serialização do `numeric` de adesão/T0 e das taxas antes do arredondamento de apresentação, inclusive para frações como 2/3 e para diferenças negativas.
  Opções: a) `numeric` sem escala no banco, JSON number e duas casas somente na UI; b) escala fixa de 6 casas no backend e duas na UI; c) retornar valores como strings decimais para evitar perda no cliente.
  Sugestão: opção b - oferece precisão reprodutível e evita diferenças entre drivers, mantendo a exibição definida.

## Integração, operação e responsividade

- **E22** [APLICADO] [Integração Frontend] Resolver a contradição entre “não haverá `Idempotency-Key`” e `frontend/lib/api/client.ts`, que injeta automaticamente esse header em toda requisição mutável.
  Opções: a) o cliente dedicado de PA opta explicitamente por não enviar o header e o backend o ignora se chegar; b) adotar idempotência para PA e incluir replay/contrato na SPEC; c) manter o header apenas como metadado sem semântica, documentando isso.
  Sugestão: opção a - respeita o escopo sem alterar o comportamento global do cliente nem criar semântica falsa de replay.

- **E23** [APLICADO] [Integração Backend/Frontend] Definir timeout e comportamento de falha da avaliação síncrona do T0. O cliente atual aborta requests após 15 segundos, mas a SPEC exige que uma falha do avaliador reverta o evento de origem.
  Opções: a) adotar os 15 segundos existentes e exigir que a RPC termine dentro desse limite; b) definir timeout específico maior para mutações/T0 e `Retry-After` ou mensagem de nova tentativa; c) mover a avaliação para job assíncrono, contrariando a regra de atomicidade síncrona.
  Sugestão: opção b - mantém a atomicidade e evita que uma operação válida pareça falha por exceder o timeout genérico do frontend.

- **E24** [APLICADO] [Segurança/RLS] Definir explicitamente que `pa_results_service.py` recebe o cliente autenticado de `get_db` por injeção da rota, sem fallback para `get_admin_db`; o padrão atual de `MandatoryCampaignService()` possui fallback administrativo.
  Opções: a) injetar `get_db` em todas as leituras e RPCs de rota; b) usar `get_admin_db` somente em RPCs SECURITY DEFINER e bloquear consultas diretas administrativas; c) manter fallback administrativo com validação duplicada no serviço.
  Sugestão: opção a - mantém o RLS aplicado no caminho HTTP e elimina dependência de uma validação duplicada para isolamento de tenant.

- **E25** [APLICADO] [Frontend Responsivo] Fixar breakpoints e o comportamento dos elementos densos em mobile: tabela, filtros, navegação local, diálogos e gráficos. “Rolagem controlada” não define o que permanece fixo nem a ordem de reflow.
  Opções: a) reutilizar breakpoints Tailwind `sm`/`md`, tabela com rolagem horizontal e filtros empilhados; b) definir layout mobile específico com colunas substituídas por cards; c) permitir overflow geral da página.
  Sugestão: opção a - aproveita os padrões existentes e preserva a tabela como fonte precisa sem duplicar a apresentação.
