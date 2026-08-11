# Relatório de Validação de Sprints - Auditoria de Segurança Oslo

Data: 2026-07-15  
SPEC: `C:\Users\pablo\OneDrive\Documentos\Oslo\.lionclaw\Security\SPECsecurity-20260715_121936.md`  
Plano: `C:\Users\pablo\OneDrive\Documentos\Oslo\docs\Docs20260715_121936\sprints20260715_121936.json`

## Resultado geral

**Status: AJUSTES NECESSÁRIOS antes da aprovação.**

Os seis findings possuem cobertura nominal, e não há finding totalmente ausente. Contudo, partes obrigatórias do ciclo de sessão não estão convertidas em critérios de aceite explícitos, duas sprints excedem um escopo seguro para três rounds, há critérios não determinísticos e existem hints incompletos ou inválidos. O plano não deve ser aprovado no estado atual.

## Cobertura

### S1 - [OK] Mapeamento dos seis findings

| Finding | Sprints/features que cobrem | Status |
|---|---|---|
| ALTO-001 - Revogação fail-closed | sprint-002/feat-004 a feat-006; sprint-003/feat-007 e feat-008; sprint-008/feat-025 a feat-027; sprint-011/feat-034 e feat-036 | Coberto |
| MEDIO-001 - Rate limiting resiliente | sprint-001/feat-001 e feat-002; sprint-004/feat-011 a feat-013; sprint-008/feat-026 e feat-027; sprint-009/feat-029 e feat-030 | Coberto |
| MEDIO-002 - Logout server-side | sprint-002/feat-004 a feat-006; sprint-005/feat-014 a feat-016; sprint-009/feat-030 | Coberto |
| MEDIO-003 - JWT estrito | sprint-001/feat-001; sprint-003/feat-009; sprint-008/feat-026 e feat-027; sprint-011/feat-034 | Coberto |
| ALTO-003 - IA sem bloquear event loop | sprint-001/feat-002 e feat-003; sprint-006/feat-017 a feat-020; sprint-008/feat-025 a feat-027; sprint-010/feat-031 | Coberto |
| ALTO-004 - Multipart seguro | sprint-001/feat-001; sprint-007/feat-021 a feat-024; sprint-008/feat-025 a feat-027; sprint-010/feat-032 e feat-033; sprint-011/feat-035 | Coberto |

### S2 - [AJUSTE NECESSÁRIO] Requisitos de sessão cobertos apenas implicitamente

Os seguintes requisitos da SPEC não possuem critério de aceite inequívoco e rastreável:

1. Preservação explícita dos atributos do cookie: `Secure` em produção, `SameSite=None` em produção, `SameSite=Lax` em desenvolvimento e `Path=/`.
2. Renovação deslizante coordenada do cookie e de `session_token:{session_id}`, sem permitir que a chave Redis sobreviva à validade real do access token.
3. No login, autenticação Supabase com timeout e leitura do perfil com o JWT do usuário, validando papel esperado e `hospital_id` antes de emitir a sessão.

**Ajuste proposto:** ampliar os critérios de `feat-006` e `feat-013`, além da matriz integrada de `feat-034`, sem criar nova funcionalidade.

### S3 - [OK] Requisitos transversais

A proteção de `Origin`/`Referer`, RLS, observabilidade, idempotência de IA, contratos do frontend, transição de cookies legados e retirada posterior da compatibilidade aparecem no plano.

### S4 - [AJUSTE NECESSÁRIO] Metadado do projeto conflita com o escopo da SPEC

`project.description` descreve uma auditoria ampla de secrets, OWASP, isolamento e qualidade, enquanto a SPEC determina exclusivamente a remediação dos seis findings e proíbe implementar ALTO-002, ALTO-005 e ALTO-006. Embora as features das sprints não incluam esses itens, o contexto global pode induzir expansão de escopo.

**Ajuste proposto:** substituir a descrição do projeto por uma descrição de remediação restrita aos seis findings e registrar explicitamente o escopo negativo.

### S5 - [OK COM RESSALVA] Scope creep funcional

Não foi encontrada feature funcional fora da SPEC. `feat-035` e `feat-036` correspondem aos passos de rollout e à transição de dados exigidos pela própria SPEC. A ressalva é apenas o metadado amplo registrado em S4.

## Dependências

### S6 - [OK] Ordem lógica e ausência de ciclos

Backend e fundações precedem seus consumidores frontend; integração e regressão vêm após os módulos correspondentes. Não há dependência circular nem referência a sprint inexistente.

### S7 - [MELHORIA RECOMENDADA] Grafo excessivamente serializado

As sprints 009, 010 e 011 listam quase todas as sprints anteriores, mesmo quando consomem apenas contratos específicos. Isso não quebra a correção, mas impede paralelismo e dificulta identificar dependências reais.

**Ajuste proposto:** manter apenas dependências diretas, por exemplo: sprint-009 em sprint-004, sprint-005 e sprint-008; sprint-010 em sprint-006, sprint-007 e sprint-009. A sprint final continua dependente das entregas que valida.

## Sizing

### S8 - [AJUSTE NECESSÁRIO] sprint-007 grande demais para três rounds

Ela combina atualização de dependência, middleware ASGI de limite de corpo, controle estrutural do parser, validação de imagem, parsing e descompactação segura de planilha, execução fora do event loop e regressões de três CVEs. São superfícies distintas e de alto risco.

**Ajuste proposto:** dividir em duas sprints: transporte/parser multipart (`feat-021`, `feat-022` e regressões estruturais) e validação de conteúdo de imagem/planilha (`feat-023` e testes funcionais/expansão).

### S9 - [AJUSTE NECESSÁRIO] sprint-011 mistura validação, rollout e cutoff operacional

A sprint reúne matriz integrada, gates de toolchain, construção de artefato, documentação de rollout e uma migration final condicionada a uma janela real de quatro horas. Isso excede três rounds e mistura entrega verificável em repositório com estado operacional externo.

**Ajuste proposto:** separar a regressão/gate reproduzível da preparação do encerramento legado. A sprint de cutoff deve produzir migration, testes pré/pós-cutoff e procedimento, sem exigir que o agente aguarde quatro horas ou aplique a migration em produção.

### S10 - [OK] Demais estimativas

As demais sprints têm de três a quatro features coesas e estimativas de dois ou três rounds compatíveis com a complexidade declarada.

## Critérios de aceite

### S11 - [AJUSTE NECESSÁRIO] Critérios não determinísticos

1. `feat-024`: “sem crescimento quadrático observável ou indisponibilidade” não define tamanhos de entrada, repetição, métrica ou limiar.
2. `feat-027`: “referências truncadas e não reversíveis” não define formato permitido nem asserções objetivas de sanitização.
3. `feat-020`: o limite de 500 ms está na SPEC e deve permanecer, mas o plano não determina relógio, número de amostras ou isolamento da dependência lenta simulada, o que pode gerar teste instável.

**Ajuste proposto:** tornar os testes determinísticos com fixtures e tamanhos definidos, medição por relógio monotônico, limite/razão explicitados e asserções negativas sobre valores sensíveis completos.

### S12 - [OK] Conflitos com a SPEC

Não foram encontrados critérios que contradigam diretamente os status HTTP, contratos de request/response, limites numéricos ou escopo negativo da SPEC.

## Hints e contexto

### S13 - [AJUSTE NECESSÁRIO] Hint de arquivo inexistente

`sprint-011.hints.existing_files` referencia `RAILWAY_ERRORS.md`, mas esse arquivo não existe na raiz atual do projeto.

**Ajuste proposto:** remover a referência ou substituí-la por um documento de deploy realmente existente. Não criar documento fora do DOCS DIR apenas para satisfazer o hint.

### S14 - [AJUSTE NECESSÁRIO] Superfície real de planilha omitida

A sprint-010 exige alterar “a superfície de planilha”, mas omite o arquivo existente `frontend/components/SpreadsheetUpload.tsx` em `hints.existing_files`. O componente foi confirmado na árvore do projeto.

**Ajuste proposto:** adicionar esse path aos hints e incluir `SpreadsheetUpload` nas interfaces relevantes.

### S15 - [MELHORIA RECOMENDADA] Contexto entre sprints

Os hints posteriores geralmente referenciam corretamente settings, exceções, contratos e arquivos das sprints anteriores. Após a divisão proposta em S8 e S9, as novas dependências e notas devem mencionar explicitamente os artefatos produzidos pela sprint anterior correspondente.

## Ajustes pendentes de concordância

1. Explicitar critérios do ciclo de sessão indicados em S2.
2. Restringir `project.description` conforme S4.
3. Simplificar dependências diretas conforme S7.
4. Dividir sprint-007 conforme S8.
5. Dividir sprint-011 conforme S9.
6. Tornar critérios determinísticos conforme S11.
7. Corrigir hints conforme S13 e S14.

Nenhuma alteração foi feita no arquivo de sprints até o momento.
