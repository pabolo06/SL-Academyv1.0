# Relatório de validação de sprints — sobreaviso-importacao-planilha

Data: 23/09/2026  
Fontes revisadas integralmente: `SPEC20260922_103002.md` e `sprints20260922_103002.json`.

## Resultado

O plano cobre o fluxo funcional e técnico principal da SPEC. Os ajustes V1–V5 foram aprovados pelo usuário e aplicados em `sprints20260922_103002.json`; o plano está pronto para aprovação.

## Cobertura SPEC → sprints

| Feature da SPEC | Sprints que a cobrem | Situação |
|---|---|---|
| US-01 — baixar modelo XLSX | S2 (`feat-006`), S6 (`feat-019/020`), S7 (`feat-021`) | Coberta |
| US-02 — enviar arquivo para conferência | S2 (`feat-004/005`), S3 (`feat-010`), S6 (`feat-019`), S7 (`feat-021`) | Coberta |
| US-03 — escolher aba XLSX | S2 (`feat-005`), S6 (`feat-018/019`), S7 (`feat-021`) | Coberta |
| US-04 — interpretação CSV | S2 (`feat-005`), S3 (`feat-007/010`), S7 (`feat-022`) | Coberta |
| US-05 — prévia validada | S3 (`feat-007/010`), S6 (`feat-018/019`), S7 (`feat-022`) | Coberta |
| US-06 — resolver especialidade e contato | S3 (`feat-008`) | Coberta |
| US-07 — validar e materializar datas, horários e período | S3 (`feat-009`) | Coberta |
| US-08 — confirmar prévia íntegra e atômica | S4 (`feat-011/012/014`), S7 (`feat-023`) | Coberta |
| US-09 — detectar divergência entre prévia e confirmação | S4 (`feat-011/012`), S7 (`feat-023`) | Coberta |
| US-10 — refazer prévia expirada | S4 (`feat-011/013`), S7 (`feat-023`) | Coberta |
| US-11 — replay, pendência e recuperação explícita | S4 (`feat-012/013/014`), S6 (`feat-019`), S7 (`feat-023`) | Coberta |
| Contratos, RLS, idempotência, segredo, rate limits e migration 070 | S1, S3, S4, S5 | Coberta |
| Testes de backend, capacidade, isolamento e regressão | S5 | Coberta |
| Testes de frontend e de ponta a ponta exigidos pela SPEC | S8 (`feat-025` a `feat-028`) | Coberta |

Nenhuma sprint introduz funcionalidade fora do escopo definido na SPEC. Também não foram identificadas dependências circulares.

## Achados

### V1 — Crítico — testes de ponta a ponta ausentes e contraditos

A seção 4.7 da SPEC exige testes de componente **e de ponta a ponta** para o fluxo da interface. Em oposição, a configuração do plano fixa `use_playwright: false` e o critério de `feat-027` determina que os testes não exijam Playwright. S8 cobre somente testes unitários/de componente, portanto a exigência de E2E não possui sprint executável.

**Ajuste proposto:** alterar a configuração para habilitar Playwright e incluir em S8 um feature/critério explícito de E2E para download autenticado, seleção de aba, prévia, bloqueio por erro, confirmação e estados 410/409. Se a decisão de produto for não usar E2E, a SPEC — fonte de verdade — deve ser corrigida antes de aprovar o plano.

### V2 — Crítico — medição de capacidade não tem caminho de correção

S5 exige reduzir `ON_CALL_IMPORT_MAX_ROWS` caso 5.000 linhas não satisfaçam as desigualdades da SPEC. Porém, seus hints proíbem modificar código de produção, e nenhuma sprint posterior está reservada para aplicar essa redução. Assim o plano não consegue cumprir a SPEC no cenário previsto por ela.

**Ajuste proposto:** permitir explicitamente em S5 a alteração limitada da configuração e do `.env.example` resultante da medição, ou criar uma sprint corretiva imediatamente após S5 e antes de S6/S7. O relatório de capacidade também deve ter caminho versionado definido no critério de aceite.

### V3 — Alto — hints da camada frontend apontam para caminho inexistente

S6 e S7 referenciam `frontend/lib/fetchApi.ts`, mas o repositório atual expõe `fetchApi` em `frontend/lib/api/client.ts`. Em S6, `frontend/types/on_call.ts` também aparece como arquivo existente embora seja justamente criado nessa sprint. Esses hints podem levar a edição em caminho errado ou a tempo perdido de descoberta.

**Ajuste proposto:** trocar a referência pelo caminho `frontend/lib/api/client.ts` e marcar `frontend/types/on_call.ts` como arquivo a criar em S6; manter as referências a ele como dependência criada nas sprints posteriores.

### V4 — Médio — critérios visuais parcialmente subjetivos

O critério de S7/`feat-024` “preserva a composição visual” acima de 640 px não é verificável apenas por código. A SPEC exige comportamento responsivo, mas o plano deve expressá-lo em condições objetivas.

**Ajuste proposto:** substituir por critérios observáveis: classes/breakpoints esperados, ações e métricas em linhas não empilhadas em `sm` ou superior, e contêineres horizontais apenas nas tabelas indicadas.

### V5 — Médio — observabilidade sensível está apenas parcialmente especificada

A SPEC limita logs a tipo do erro e correlação HMAC curta, vedando arquivo, telefone, contato, hash bruto, contexto, tokens e segredos. S2 só diz genericamente que tais dados não são registrados; não define a correlação curta permitida nem um critério/teste que proteja a política.

**Ajuste proposto:** acrescentar a S2 ou S5 um critério objetivo de logs estruturados com tipo de erro e correlação HMAC truncada, acompanhado de teste que assegure a ausência dos campos proibidos.

## Dependências, dimensionamento e contexto

- **Ordem:** S1 → S2 → S3 → S4 respeita as dependências de persistência, parser, prévia e confirmação. S6/S7 só começam após o backend que consomem. S8 depende corretamente da interface.
- **Dependências excessivas:** S6 e S7 dependem de S5, embora possam depender apenas de S1–S4 e, no caso de S7, de S6. Manter S5 como barreira serial reduz paralelismo sem necessidade funcional; a exceção é a configuração final do timeout, tratada por V2.
- **Sizing:** S2, S3 e S4 têm escopo alto, porém seus três a quatro blocos formam incrementos coesos e os três rounds estimados são defensáveis. S5 é a sprint de maior risco: mistura ampla suíte sob RLS com benchmark que pode demandar alteração de configuração; V2 deve ser resolvida para torná-la executável.
- **Aceite e contexto:** os principais contratos estão bem detalhados. Além de V3, S5 precisa nomear o arquivo versionado do relatório de capacidade e a estratégia/ambiente de banco de teste, para tornar o aceite reproduzível.

## Ajustes aplicados em 23/09/2026

1. **V1 resolvido:** Playwright foi habilitado no plano com `playwright_workers: 1`. S8 recebeu `feat-028`, que executa E2E com mocks de rede e `--workers=1`, sem produção ou credenciais/dados de produção.
2. **V2 resolvido:** S5 agora define o relatório de capacidade em `docs/Docs20260922_103002/on-call-import-capacity-sprint-005.md`, exige banco local/de teste com o trigger ativo e permite exclusivamente reduzir `ON_CALL_IMPORT_MAX_ROWS` ao maior valor seguro medido. A margem de 50% e a medição não podem ser alteradas; qualquer redução deve relatar teto e timeouts usados.
3. **V3 resolvido:** S6 e S7 passaram a referenciar `frontend/lib/api/client.ts`. S6 declara `frontend/types/on_call.ts` como arquivo a criar e registra o precedente `frontend/lib/api/hospital.ts` / `RESEND_INVITE_TIMEOUT_MS = 20_000`.
4. **V4 resolvido:** S7 fixa o comportamento responsivo verificável abaixo de 640 px e a composição horizontal a partir de `sm` (640 px), sem ampliar o escopo de otimização mobile.
5. **V5 resolvido:** S2 e S5 definem e testam logs limitados a tipo de erro e identificador derivado por HMAC, vedando todos os dados sensíveis indicados na SPEC.

## Verificação pós-edição

- JSON válido; 8 sprints e 28 features.
- Nenhuma referência remanescente a `frontend/lib/fetchApi.ts`.
- Nenhuma proibição remanescente de Playwright.
- Todas as 11 histórias da SPEC possuem sprint correspondente.
