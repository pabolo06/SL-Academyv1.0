# Sugestões de enriquecimento da SPEC - Integração funcionalidades faltantes painel gestor

## Painel de Escala IA

- **E1** [APLICADO] [Painel de Escala IA / Escala Operacional] A SPEC descreve contratos de escala que não batem com o código atual: `POST /api/schedule/slots` vs `POST /api/schedule/{schedule_id}/slots`, `POST /api/schedule/{schedule_id}/publish` vs `PATCH /api/schedule/{schedule_id}/publish`, `DELETE` retornando `{ success: true }` vs `204` sem body, `getDoctors` retornando `{ doctors: [...] }` com `name/email` vs array direto com `id/full_name`, e slots usando `doctor_name` vs tipo atual `doctor_email` preenchido com nome.
  Opções: a) ajustar a SPEC para refletir os contratos existentes e manter escopo sem backend novo; b) manter a SPEC como está e exigir alteração dos endpoints/backend/clientes; c) criar uma camada adaptadora frontend que traduza os contratos atuais para o formato da SPEC.
  Sugestão: opção a - é a alternativa mais coerente com a decisão já documentada de não criar endpoints nem alterar backend nesta feature.

- **E2** [APLICADO] [Painel de Escala IA / Trocas de Plantão] A SPEC descreve contratos de trocas diferentes dos clientes e rotas atuais: pendências como `{ requests: [...] }` vs array direto; aprovação em `/api/shift-swap/{request_id}/approve` vs `/api/shift-swap/approve/{request_id}`; rejeição em `/api/shift-swap/{request_id}/reject` vs `/api/shift-swap/reject/{request_id}`; `batch-constraints` recebendo `{ request_ids: [...] }` e retornando lista vs body array direto e retorno `Record<requestId, result>`; status de aprovação como `APPROVED` vs enum atual `APPROVED_MANUAL`/`APPROVED_AUTO`.
  Opções: a) corrigir a SPEC para os contratos existentes; b) alterar backend e frontend para os paths e formatos descritos na SPEC; c) aceitar ambos os formatos temporariamente para compatibilidade.
  Sugestão: opção a - reduz risco e evita ampliar o escopo com migração de contratos.

- **E3** [APLICADO] [Painel de Escala IA / Chat consultivo IA] O contrato do chat está inconsistente: a SPEC permite `role: system|user|assistant` e resposta `{ message: { role, content } }`, mas o código aceita apenas mensagens `user|assistant` e retorna `{ reply, tool_calls_made, swap_created }`. Também falta definir exatamente como o contexto agregado da semana será enviado ao endpoint atual, já que não existe campo `context` no contrato de rostering.
  Opções: a) ajustar a SPEC para usar o contrato atual e enviar o contexto agregado como primeira mensagem `user` padronizada; b) alterar o backend para aceitar um campo `context` separado e manter mensagens só do usuário; c) alterar backend/frontend para o formato `{ message: ... }` previsto na SPEC.
  Sugestão: opção a - preserva o endpoint existente, mas precisa especificar a copy/formato da mensagem de contexto para evitar envio acidental de dados sensíveis.

- **E4** [APLICADO] [Painel de Escala IA / Grade semanal] A SPEC não define como calcular e exibir cobertura quando existem múltiplos slots no mesmo `slot_date` + `shift`, nem se o cálculo de `uncovered_shifts_count` deve usar os 21 pares únicos de dia/turno ou a contagem bruta de slots. Um desenvolvedor teria que assumir se uma célula é considerada coberta por qualquer slot, se múltiplos médicos aparecem na mesma célula, e como isso afeta o resumo.
  Opções: a) considerar coberto cada par único `slot_date + shift` que tenha pelo menos um slot e, em múltiplos slots, exibir todos os nomes/contador na célula; b) considerar duplicidade como erro visual e mostrar apenas o primeiro slot; c) alterar a UI para permitir múltiplas células por turno quando houver mais de um médico.
  Sugestão: opção a - mantém a grade 7x3 fixa e evita subcontar cobertura quando há mais de um profissional no mesmo turno.

- **E5** [APLICADO] [Painel de Escala IA / Estados parciais] A SPEC diz que escala e trocas devem carregar em paralelo e que o loading não deve apagar permanentemente dados anteriores, mas não define o comportamento quando apenas uma das chamadas falha, quando a semana muda com dados antigos ainda visíveis, ou quando uma requisição anterior retorna depois de uma mais nova.
  Opções: a) manter o último estado bem-sucedido visível com indicador "Atualizando..." e substituir apenas quando a resposta da semana atual chegar; b) limpar a tela da semana e mostrar skeleton completo a cada troca; c) tratar escala e trocas como blocos independentes, cada um com loading/erro próprio.
  Sugestão: opção c - combina melhor com falha parcial, especialmente porque trocas pendentes são globais e não dependem da semana selecionada.

- **E6** [APLICADO] [Painel de Escala IA / Copy de UI] A SPEC define tipos de estado, mas não fixa textos de loading, vazio, erro, CTAs, chat pronto/sem contexto/indisponível e mensagens de pendência. Isso deixa copy sensível ao julgamento do implementador em uma feature cujo objetivo é padronizar nomenclatura.
  Opções: a) adicionar uma tabela de copy obrigatória para os principais estados do Painel de Escala IA; b) manter só diretrizes de nomenclatura e permitir copy livre; c) definir apenas labels de CTAs, deixando descrições livres.
  Sugestão: opção a - remove ambiguidade e protege a consistência da experiência gerencial.

## Contratos compartilhados e páginas gerenciais

- **E7** [APLICADO] [Equipe Hospitalar / Trilhas / Central de Dúvidas] A SPEC documenta alguns retornos como objetos envelopados (`{ users: [...] }`, `{ doubts: [...] }`) e campos como `name/email`, mas os clientes atuais usam arrays diretos (`User[]`, `Track[]`, `Doubt[]`) e, em equipe, o backend lista `id/full_name/role/is_focal_point/created_at/hospital_id` sem `email`. Falta decidir se a SPEC deve refletir o contrato existente ou se a implementação deve ampliar o backend.
  Opções: a) corrigir a SPEC para arrays diretos e campos existentes; b) manter wrappers/campos da SPEC e exigir mudança de backend/clientes; c) manter arrays diretos, mas adicionar `email` ao endpoint de equipe.
  Sugestão: opção a - respeita o escopo de integração visual sem novos contratos; se e-mail for necessário na UI, isso deve virar decisão explícita separada.

- **E8** [APLICADO] [Navegação e Dashboard Gestor] A SPEC diz que CDSS, Watcher, Occupational e Burnout não devem ser promovidos como fluxos ativos, mas não define se links existentes devem ser removidos apenas de menu/dashboard, ocultados por feature flag, ou se as rotas devem permanecer acessíveis por URL direta.
  Opções: a) remover/ocultar esses itens apenas da navegação e dashboard, preservando rotas existentes; b) bloquear acesso às rotas nesta feature; c) manter itens secundários em área avançada/administrativa.
  Sugestão: opção a - cumpre a intenção de não promover fluxos ativos sem quebrar compatibilidade de rotas existentes.

- **E9** [APLICADO] [Design System / Responsividade] A SPEC pede desktop em matriz 7x3 e mobile em lista, mas não define breakpoint, tokens exatos para neutro/sucesso/alerta/erro, nem layout de skeleton. Como o objetivo é preservar o design atual, ainda falta apontar quais breakpoints e classes/tokens devem reger a mudança.
  Opções: a) usar breakpoints Tailwind existentes (`md` para matriz, abaixo de `md` lista) e tokens/classes já presentes nas páginas gerenciais; b) definir novos tokens específicos para escala; c) deixar a decisão para o implementador.
  Sugestão: opção a - é consistente com "não fazer redesign profundo" e reduz variação visual.

- **E10** [APLICADO] [Testes e verificação] A SPEC lista requisitos funcionais e não funcionais, mas não define quais testes mínimos devem ser criados/atualizados para proteger os contratos mais arriscados: remoção do fluxo médico em `/manager/rostering`, ausência de chamadas mutáveis no Painel de Escala IA, nomenclatura de navegação/header/dashboard, e falha isolada do chat.
  Opções: a) adicionar critérios de teste frontend focados nesses fluxos, com unit/component tests quando houver infraestrutura e typecheck/lint como mínimo; b) exigir E2E Playwright para todos os fluxos gerenciais afetados; c) não especificar testes e confiar na validação manual.
  Sugestão: opção a - dá cobertura proporcional ao risco sem transformar uma feature de integração em uma suíte E2E ampla.
