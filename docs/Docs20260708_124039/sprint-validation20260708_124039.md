# Validação de Sprints - Equipes, Minha equipe e trocas de plantão

Arquivo de SPEC analisado: `C:\Users\pablo\dev\Oslo\docs\Docs20260708_124039\SPEC20260708_124039.md`  
Arquivo de sprints analisado: `C:\Users\pablo\dev\Oslo\docs\Docs20260708_124039\sprints20260708_124039.json`  
Status geral: **AJUSTES APLICADOS**

## S1 - Cobertura geral da SPEC
Status: **OK COM AJUSTES**

Mapeamento principal:
- US-01, US-02, US-03: cobertas por `sprint-001`, `sprint-002`, `sprint-006`.
- US-04, US-05, US-06, US-07: cobertas por `sprint-001`, `sprint-003`, `sprint-006`.
- US-08: coberta por `sprint-002`, `sprint-006`.
- US-09, US-10, US-11: cobertas por `sprint-003`, `sprint-007`.
- US-12, US-13, US-13A: cobertas por `sprint-001`, `sprint-004`, `sprint-008`.
- US-14, US-15, US-16, US-17, US-18, US-19: cobertas por `sprint-001`, `sprint-005`, `sprint-009`.
- Segurança, RLS/RPC e testes obrigatórios: cobertos por `sprint-001`, `sprint-010`, com pontos a reforçar nas sprints funcionais.

Lacunas de cobertura identificadas:
- **S1.1 - Regra de edição de setor do E1 não está explícita.** `sprint-002/feat-004` cobre a regra de exatamente um entre `sector_id` e `new_sector_name` para criação, mas a SPEC exige regra específica em edição: quando houver alteração de setor, exatamente um deve ser informado; se o setor não for alterado, ambos podem ficar ausentes.
- **S1.2 - Teto e ordenação de membros por equipe não estão explícitos no backend funcional.** A SPEC E13 exige até 200 vínculos ativos por equipe, ordenados por `is_primary DESC`, `role`, `doctor_name ASC`, com erro controlado se exceder. O plano menciona limite/ordenação para equipes e candidatos, mas não para membros no serviço de equipes.
- **S1.3 - Validação CSRF por `Origin`/`Referer` não aparece em todas as sprints funcionais de mutação.** `sprint-002` e `sprint-003` citam a regra; `sprint-004` e `sprint-005` têm várias mutações e dependem só da cobertura final em `sprint-010`. Pela SPEC E17, isso deve estar nos critérios das sprints funcionais de escala e trocas.
- **S1.4 - Copy obrigatória de equipe inativa não está coberta.** A SPEC E15 exige “Esta equipe está inativa e não pode ser usada em novos vínculos ou plantões.” para bloqueios de vínculo/plantão. O plano cobre bloqueio, mas não essa copy.
- **S1.5 - Fluxo médico de `/shifts/swap` não explicita listagem/cancelamento de solicitações próprias pendentes.** A SPEC inclui `GET /api/shift-swap/my-requests` e cancelamento próprio pendente; `sprint-009` menciona sucesso de cancelar, mas não exige renderizar solicitações próprias ou ação de cancelamento pendente.
- **S1.6 - Responsividade do editor de slot em tela cheia abaixo de `md` não está explícita.** A SPEC E14 exige editor de slot em tela cheia no mobile; `sprint-008` cobre filtros empilhados e Kanban com scroll, mas não o editor.
- **S1.7 - Rejeição de `Origin` ausente não está explicitada nos testes.** `sprint-010/feat-031` fala em rejeitar `Origin` ou `Referer` fora da allowlist, mas a SPEC E17 também exige rejeitar origem ausente quando não houver `Referer`.

Features sem sprint correspondente:
- Nenhuma feature macro da SPEC ficou totalmente sem sprint.
- As lacunas acima são requisitos específicos dentro de features já planejadas.

Sprints com possível escopo fora da SPEC:
- Nenhuma sprint introduz feature fora da SPEC.

## S2 - Dependências e ordem
Status: **OK**

- `sprint-001` antes de backend funcional está correto.
- `sprint-002` antes de vínculos e frontend de equipes está correto.
- `sprint-003` antes de `/my-team` e frontend de equipes está correto.
- `sprint-004` antes do frontend de escala está correto.
- `sprint-005` antes do frontend de trocas está correto.
- `sprint-006` antes das telas que usam `teamsApi` está correto.
- `sprint-009` depende de `sprint-008` para tipos/contratos de slot e de `sprint-005` para backend de trocas; ordem coerente.
- `sprint-010` depende de todas as funcionais; ordem coerente.

Dependências circulares:
- Nenhuma dependência circular identificada.

Dependências faltantes:
- Nenhuma dependência crítica faltante identificada.

## S3 - Sizing
Status: **AJUSTES RECOMENDADOS**

- `sprint-001`: alta complexidade, mas escopo coerente para 3 rounds se o Coder for especializado em banco/RLS.
- `sprint-005`: alta complexidade com candidatos, criação/listagem, decisão/cancelamento, fila e rotas 410. Ainda executável em 3 rounds, mas é uma sprint densa.
- `sprint-006`: alta complexidade com tipos, cliente, página de gestão e painel de membros. Executável em 3 rounds, mas depende de bons hints.
- **S3.1 - `sprint-010` está grande demais para uma única sprint final.** Ela concentra testes backend, RLS/RPC/segurança, testes frontend/typecheck e verificação final. Mesmo com 4 features, o volume cobre todos os domínios críticos da SPEC e pode passar de 3 rounds. Recomendação: dividir em duas sprints:
  - nova `sprint-010`: testes backend, RLS/RPC e segurança;
  - nova `sprint-011`: testes frontend, typecheck e verificação final.

## S4 - Critérios de aceite
Status: **AJUSTES NECESSÁRIOS**

Critérios bons/verificáveis:
- A maioria dos critérios usa endpoints, arquivos, status codes, campos e mensagens exatas.
- Critérios de migrations, RLS, RPC, `shift_type`, limites de texto e rotas 410 são verificáveis.

Critérios problemáticos:
- **S4.1 - “sem padrão N+1 evidente no código” em `sprint-005/feat-016` é subjetivo.** Melhor trocar por critério verificável: fila pendente deve montar dados de solicitante, alvo, slot, equipe e setor em consulta agregada ou número fixo de consultas documentado, sem consulta por item da lista.
- **S4.2 - “comportamento responsivo essencial abaixo de md quando houver padrão de teste disponível” em `sprint-010/feat-032` é condicional e pouco verificável.** Melhor exigir teste quando houver infraestrutura existente; se não houver, registrar bloqueio com arquivo/erro exato em `SPEC_PROGRESS.md`.
- **S4.3 - Critérios de não sobreposição visual são difíceis de verificar só por código.** Como a SPEC exige responsividade, manter, mas complementar com critérios estruturais mais verificáveis: classes/layout mobile, cards/listas abaixo de `md`, truncamento/quebra em campos longos e ações visíveis sem hover.

Conflitos com SPEC:
- Nenhum conflito direto identificado.

## S5 - Hints e contexto para Coder
Status: **OK COM AJUSTES**

- Hints referenciam `SPEC_PROGRESS.md` em todas as sprints, o que ajuda continuidade.
- Hints incluem arquivos existentes relevantes em backend, frontend e Supabase.
- Interfaces principais estão documentadas por sprint.

Melhorias recomendadas:
- **S5.1 - Adicionar às sprints 004 e 005 nota explícita de `Origin`/`Referer` contra `settings.cors_origins_list`.**
- **S5.2 - Adicionar a `sprint-008` o requisito de editor de slot em tela cheia abaixo de `md`.**
- **S5.3 - Adicionar a `sprint-009` referência explícita a `getMyRequests` na UI e cancelamento de solicitação própria pendente.**
- **S5.4 - Se `sprint-010` for dividida, atualizar dependências e metadata para incluir `sprint-011`.**

## Ajustes propostos para o JSON de sprints
Status: **APLICADO**

1. Em `sprint-002/feat-004`, adicionar critério sobre regra de edição de setor do E1.
2. Em `sprint-002/feat-005`, adicionar critério sobre limite/ordenação de membros ativos por equipe e erro controlado ao exceder 200.
3. Em `sprint-003/feat-007` e `sprint-004/feat-012`, adicionar copy obrigatória de equipe inativa.
4. Em `sprint-004/feat-012` e `sprint-005/feat-014` ou `feat-015`, adicionar critérios de validação `Origin`/`Referer`.
5. Em `sprint-008/feat-025`, adicionar editor de slot em tela cheia abaixo de `md`.
6. Em `sprint-009/feat-027`, adicionar listagem de solicitações próprias e cancelamento de pendentes.
7. Em `sprint-010/feat-031`, explicitar rejeição quando `Origin` estiver ausente e não houver `Referer`.
8. Trocar critério subjetivo de N+1 em `sprint-005/feat-016` por critério verificável de consulta agregada/número fixo de consultas.
9. Trocar critério condicional de responsividade em `sprint-010/feat-032` por critério verificável ou registro obrigatório de bloqueio.
10. Dividir `sprint-010` em duas sprints para sizing:
    - `sprint-010`: testes backend, RLS/RPC e segurança;
    - `sprint-011`: testes frontend, typecheck e verificação final.

## Ajustes aplicados no JSON
Status: **CONCLUÍDO**

Arquivo editado: `C:\Users\pablo\dev\Oslo\docs\Docs20260708_124039\sprints20260708_124039.json`

Alterações confirmadas:
- `sprint-002/feat-004`: adicionado critério de regra E1 para edição de setor.
- `sprint-002/feat-005`: adicionado limite/ordenação de membros ativos por equipe e erro controlado ao exceder 200.
- `sprint-003/feat-007`: adicionada copy obrigatória para equipe inativa em vínculos.
- `sprint-004/feat-012`: adicionada validação `Origin`/`Referer` para mutações de slots e copy obrigatória para equipe inativa em plantões.
- `sprint-005/feat-014` e `sprint-005/feat-015`: adicionada validação `Origin`/`Referer` para mutações de trocas.
- `sprint-005/feat-016`: critério subjetivo de N+1 substituído por critério verificável de consulta agregada ou número fixo de consultas documentado.
- `sprint-008/feat-025`: adicionado requisito de editor de slot em tela cheia abaixo de `md`.
- `sprint-009/feat-027`: adicionada listagem de solicitações próprias via `getMyRequests` e cancelamento de pendentes.
- `sprint-010/feat-031`: teste de CSRF agora inclui caso de `Origin` ausente sem `Referer`.
- `sprint-010` foi reduzida para backend/RLS/RPC/segurança com `feat-030` e `feat-031`.
- Nova `sprint-011` criada para frontend/typecheck/verificação final com `feat-032` e `feat-033`.
- Metadata atualizada para `total_sprints: 11` e `total_features: 33`.

Validação pós-edição:
- JSON parseado com sucesso.
- IDs de sprints confirmados de `sprint-001` a `sprint-011`.
- `sprint-010` contém apenas `feat-030` e `feat-031`.
- `sprint-011` contém `feat-032` e `feat-033`.
- Todos os critérios novos foram encontrados no arquivo final.

## Decisão aguardada
Status: **AGUARDANDO APROVAÇÃO FINAL DO USUÁRIO**

O plano agora cobre as features principais e os requisitos específicos da SPEC identificados nesta validação. Não há lacuna crítica pendente no plano após os ajustes aplicados.
