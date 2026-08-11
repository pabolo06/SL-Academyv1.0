# Sugestões de enriquecimento - SPEC Equipes, Minha equipe e trocas de plantão

## Gestão de equipes e setores

- **E1** [APLICADO] [Gestão de equipes e setores] A SPEC permite `sector_id` e `new_sector_name` nos payloads de criação/edição de equipe, mas não define o comportamento quando ambos são enviados, quando ambos estão ausentes, ou quando `new_sector_name` normaliza para vazio.
  Opcoes: a) exigir exatamente um entre `sector_id` e `new_sector_name`; b) priorizar `sector_id` e ignorar `new_sector_name`; c) permitir ambos somente se o novo setor for usado para substituir o setor existente.
  Sugestao: opcao a - reduz ambiguidade de validação, simplifica UI e evita criação acidental de setor não usado.

- **E2** [APLICADO] [Gestão de equipes e setores] A SPEC define unicidade de setor por nome normalizado, mas não define o comportamento quando o gestor informa `new_sector_name` já existente no mesmo hospital.
  Opcoes: a) reutilizar o setor ativo existente e vincular a equipe a ele; b) retornar 409 e pedir seleção do setor existente; c) criar novo setor com sufixo automático.
  Sugestao: opcao a - melhora retry/idempotência do fluxo embutido e evita erro desnecessário quando a intenção operacional é clara.

- **E3** [APLICADO] [Gestão de equipes e setores] A SPEC não define limites máximos para `hospital_sectors.name`, embora defina limite para `hospital_teams.name` no modelo existente do projeto.
  Opcoes: a) limitar setor a 160 caracteres, alinhado ao nome de equipe; b) limitar setor a 100 caracteres; c) deixar apenas como `text` sem limite de aplicação.
  Sugestao: opcao a - mantém consistência com `HospitalTeamCreate.name` e evita divergência entre banco, Pydantic e UI.

## Vínculos médico-equipe

- **E4** [APLICADO] [Vínculos médico-equipe] A SPEC aceita 200, 201 e 409 no endpoint de vínculo, mas não escolhe se uma tentativa de duplicar vínculo ativo do mesmo médico na mesma equipe retorna sucesso idempotente ou conflito.
  Opcoes: a) retornar 200 com o vínculo ativo existente quando o payload for equivalente; b) retornar 409 para qualquer duplicidade ativa; c) retornar 200 se a mesma `Idempotency-Key` for repetida e 409 para nova tentativa sem a mesma chave.
  Sugestao: opcao c - preserva idempotência real de retry sem esconder uma ação duplicada feita fora do mesmo comando.

- **E5** [APLICADO] [Vínculos médico-equipe] A SPEC não define se remover o vínculo primário de um médico promove automaticamente outra equipe ativa para primária ou deixa o médico sem equipe primária.
  Opcoes: a) não promover automaticamente; b) promover a equipe ativa mais antiga; c) bloquear remoção até o gestor escolher nova primária.
  Sugestao: opcao a - trata `is_primary` como destaque opcional, evita regra implícita e mantém remoção simples.

## Minha equipe

- **E6** [APLICADO] [Minha equipe] A SPEC usa “hoje” em `/api/teams/my-team`, `today_slots` e `status_today`, mas não define o fuso horário de cálculo da data.
  Opcoes: a) usar timezone configurado do hospital, com fallback para `America/Sao_Paulo`; b) usar timezone do servidor; c) usar timezone do navegador.
  Sugestao: opcao a - o conceito de plantão é operacional do hospital, não do cliente ou do servidor.

- **E7** [APLICADO] [Minha equipe] A SPEC define `status_today` como `on_shift|off_shift`, mas não esclarece se `on_shift` significa “tem qualquer slot hoje na equipe” ou “está atualmente em horário de plantão”.
  Opcoes: a) `on_shift` significa ter ao menos um slot publicado hoje naquela equipe; b) `on_shift` significa estar dentro do intervalo atual `start_time/end_time`; c) expandir enum para `scheduled_today|on_shift_now|off_shift`.
  Sugestao: opcao a - é compatível com turnos sem horários precisos e com o campo de escala diário descrito no MVP.

## Escala por equipe

- **E8** [APLICADO] [Escala por equipe] O projeto atual usa coluna/campo `shift`, enquanto a SPEC usa `shift_type` nos payloads novos. Falta definir a estratégia de compatibilidade e normalização.
  Opcoes: a) manter coluna `shift` no banco e expor `shift_type` apenas no contrato API/frontend; b) migrar coluna `shift` para `shift_type`; c) aceitar ambos na API temporariamente e retornar ambos.
  Sugestao: opcao a - evita migration destrutiva, preserva código existente e ainda entrega um contrato novo mais claro.

- **E9** [APLICADO] [Escala por equipe] A SPEC permite `PATCH /api/schedule/slots/{slot_id}/team` para “classificar slot legado ou corrigir contexto”, mas não define se uma troca de equipe é permitida quando já existe solicitação de troca pendente ou aprovada para o slot.
  Opcoes: a) bloquear alteração de `team_id` se houver solicitação pendente ou aprovada para o slot; b) permitir alteração e invalidar/cancelar solicitações pendentes; c) permitir alteração e exigir revalidação somente na aprovação.
  Sugestao: opcao a - evita mudar a base de elegibilidade enquanto uma troca está em andamento e reduz inconsistência operacional.

## Trocas de plantão

- **E10** [APLICADO] [Trocas de plantão] O PRD diz que rotas legadas de `/api/rostering/swaps` devem retornar 410 e não serem reativadas, mas a SPEC não inclui essa regra de compatibilidade.
  Opcoes: a) adicionar regra explícita de 410 para rotas legadas de troca em `/api/rostering/swaps`; b) deixar rotas legadas funcionando como alias temporário; c) remover rotas legadas sem resposta específica.
  Sugestao: opcao a - alinha SPEC ao PRD e evita dois caminhos concorrentes para a mesma regra crítica.

- **E11** [APLICADO] [Trocas de plantão] A SPEC informa candidatos com `is_available` e `blocked_reason`, mas o endpoint é descrito como “candidatos elegíveis”; não fica claro se candidatos bloqueados aparecem ou são filtrados.
  Opcoes: a) retornar apenas candidatos elegíveis e remover `is_available/blocked_reason`; b) retornar todos os membros ativos da equipe com `is_available` e `blocked_reason`; c) retornar elegíveis por padrão e permitir `include_blocked=true`.
  Sugestao: opcao c - mantém a lista médica simples e ainda permite diagnóstico de elegibilidade quando a UI precisar explicar bloqueios.

## Contratos, limites e UI

- **E12** [APLICADO] [Contratos e limites] A SPEC não define limites máximos para textos livres de `reason`, `decision_reason`, `notes` e `description` em todos os payloads afetados.
  Opcoes: a) definir limites explícitos: `description` 1000, `notes` 1000, `reason` 500 e `decision_reason` 500 caracteres; b) usar 1000 caracteres para todos os textos livres; c) deixar apenas validação do banco.
  Sugestao: opcao a - combina limite já existente de descrição com campos menores para justificativas operacionais.

- **E13** [APLICADO] [Contratos e limites] A SPEC não define paginação, limite ou teto operacional para listas potencialmente grandes: equipes, membros, candidatos e fila de trocas.
  Opcoes: a) sem paginação no MVP, mas documentar teto esperado e ordenação; b) paginação offset/limit em todos os endpoints de lista; c) paginação apenas para fila de trocas e membros.
  Sugestao: opcao a - reduz escopo do MVP, mas força uma expectativa testável e evita que o desenvolvedor invente paginação parcial.

- **E14** [APLICADO] [Interface e responsividade] A SPEC descreve componentes e estados, mas não define comportamento responsivo nem breakpoints críticos para `/manager/teams`, `/my-team`, `/manager/schedule` e filas de troca.
  Opcoes: a) definir regras mínimas: mobile em coluna única, tabelas viram cards/listas até `md`, Kanban usa scroll horizontal, drawers ocupam tela cheia no mobile; b) exigir apenas suporte desktop; c) deixar responsividade seguir padrão existente sem critérios.
  Sugestao: opcao a - dá critério implementável sem criar um design detalhado do zero.

- **E15** [APLICADO] [Interface e copy] A SPEC lista temas de mensagens, mas não define copy exata para estados vazios, erros principais e sucesso das mutações.
  Opcoes: a) definir textos mínimos exatos para empty/error/success mais críticos; b) deixar o desenvolvedor escrever copy seguindo os temas; c) reaproveitar apenas mensagens retornadas pelo backend.
  Sugestao: opcao a - evita inconsistência entre telas e cobre fluxos sensíveis como slot sem equipe e ausência de candidatos.

- **E16** [APLICADO] [Métricas e escopo] O PRD contém “Métricas de Sucesso” e “Escopo Negativo”, mas a SPEC não tem seções equivalentes completas; algumas regras aparecem dispersas, outras não.
  Opcoes: a) adicionar seções curtas de métricas de sucesso e escopo negativo à SPEC; b) manter apenas requisitos técnicos e deixar PRD como referência; c) incorporar somente a regra de rotas legadas e ignorar o restante.
  Sugestao: opcao a - torna a SPEC autocontida como fonte de implementação e reduz reinterpretação posterior.

## Segurança

- **E17** [APLICADO] [Segurança] O PRD contém SEC-02 exigindo proteção contra CSRF em mutações autenticadas por cookie, mas a SPEC só menciona CORS/rate limiting de forma genérica e não define validação de `Origin` ou `Referer`.
  Opcoes: a) validar `Origin` ou `Referer` contra `settings.cors_origins_list` em todas as rotas `POST`, `PATCH`, `PUT` e `DELETE` desta feature; b) confiar apenas em SameSite/CORS existentes; c) introduzir token CSRF dedicado para formulários e chamadas API.
  Sugestao: opcao a - alinha a SPEC ao PRD, reaproveita a allowlist já existente e evita criar mecanismo novo para o MVP.

## Contratos de rotas e compatibilidade

- **E18** [APLICADO] [Contratos de rotas] A SPEC define rotas gerenciais novas para equipes e vínculos (`PUT /api/manager/teams/{team_id}`, `/assignments/{assignment_id}`), mas o código existente usa `PATCH /api/manager/teams/{team_id}` e vínculos por `/api/manager/teams/{team_id}/doctors/{doctor_id}`. Falta decidir se a implementação deve migrar, manter compatibilidade ou expor ambos.
  Opcoes: a) migrar para os endpoints novos da SPEC e remover/ignorar os antigos nesta feature; b) manter apenas os endpoints existentes e ajustar a SPEC para eles; c) expor os endpoints novos como contrato principal e manter os existentes como aliases compatíveis durante o MVP.
  Sugestao: opcao c - entrega um contrato mais claro para a feature sem quebrar telas, hooks e testes legados que ainda dependem dos caminhos atuais.

## Testes

- **E19** [APLICADO] [Testes] O PRD pede testes esperados na SPEC, mas a SPEC lista apenas nomes de arquivos de teste na estrutura de pastas e não define uma matriz verificável de cenários mínimos por backend, RLS/RPC e frontend.
  Opcoes: a) adicionar seção de testes obrigatórios com cenários mínimos por domínio; b) manter apenas os nomes dos arquivos de teste; c) referenciar o PRD como fonte externa de testes.
  Sugestao: opcao a - torna a SPEC autocontida e reduz a chance de implementação sem cobertura para multi-tenant, slot sem equipe, idempotência e estados finais.
