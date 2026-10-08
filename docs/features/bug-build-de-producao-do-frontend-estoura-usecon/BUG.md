# Build de produção do frontend estoura useContext null no prerender

## Sintoma

`npm run build` no frontend falha na etapa de geração de páginas estáticas. A compilação
e a checagem de tipos passam ("✓ Compiled successfully", "Checking validity of types"),
e a quebra acontece só em "Generating static pages (0/38)".

O erro é `TypeError: Cannot read properties of null (reading 'useContext')`, repetido para
várias rotas (`/_not-found`, `/cdss` e outras), sempre com o mesmo `digest: '2822196994'`.

O build termina com exit code 1 e nenhum artefato de produção utilizável.

## Esperado vs observado

- **Esperado:** `npm run build` conclui com exit 0 e gera as 38 páginas estáticas.
- **Observado:** exit 1. Compilação e type-check passam; o prerender estático falha em
  todas as páginas com `useContext` de um objeto null.

## Passos para reproduzir

1. `cd frontend`
2. `npm ci` (no ambiente investigado o cache global do npm dava EPERM; foi preciso usar
   `NPM_CONFIG_CACHE=<cache-local> npm ci` para completar)
3. `npm run build`

Reprodução consistente: 4 execuções de build no mesmo checkout falharam do mesmo modo.

## Frequência

Sempre — nas 4 execuções de `npm run build` registradas (baseline, duas variantes de
composição do RootLayout, e o build final restaurado), o erro ocorreu de forma idêntica.

**Atualizado após o diagnóstico:** sempre, mas condicionado ao ambiente. O build falha em
todo checkout cujo `frontend/.env.local` defina `NODE_ENV`; passa onde a variável está
ausente. Ver DIAGNOSIS.md.

## Ambiente

**Checkout onde o bug foi observado:** `C:\Users\pablo\dev\Oslo`
- HEAD `d886630` — "fix(deploy): configure frontend as Vercel service" (2026-09-03)
- `frontend/package.json`: version `2.0.0`, `engines.node: "24.x"`

**Checkout ativo, NÃO testado:** `C:\Users\pablo\OneDrive\Documentos\Oslo`
- HEAD `4726cf3` (2026-09-07), **16 commits à frente** do checkout acima
- `frontend/package.json`: version `2.1.0`, `engines.node: "20.x"`

Comparação entre os dois checkouts (verificada nesta sessão):
- `frontend/app/layout.tsx` — **idêntico** nos dois
- `frontend/next.config.mjs` — **difere**
- `frontend/package-lock.json` — **difere**

**Runtime da máquina:** Node.js v25.8.0 / npm 11.11.0 (Windows 11). Não bate com nenhum
dos dois `engines` declarados; o npm emitiu `EBADENGINE` durante a instalação.

**Dependências resolvidas no checkout testado:** `next` 14.2.35, `react` 18.3.1,
`react-dom` 18.3.1, `@radix-ui/react-context` 1.1.0.

**Config relevante:** `next.config.mjs` declara `reactStrictMode: true` e
`transpilePackages: ['@radix-ui/react-context', '@radix-ui/react-dialog',
'@radix-ui/react-dropdown-menu', '@radix-ui/react-select', '@radix-ui/react-tabs',
'@radix-ui/react-toast']`. `package.json` declara `overrides` fixando `react` 18.3.1,
`react-dom` 18.3.1 e `@radix-ui/react-context` 1.1.0.

**Status na Vercel:** não verificado pelo dono; desconhecido se o deploy remoto quebra
igual ou passa.

## Evidências

Pasta de evidências do pipeline anterior (logs em UTF-16LE):
`C:\Users\pablo\dev\Oslo\.lionclaw\pipelines\bug\20260909_150801-3f7295\evidence\`

- `05-baseline-build.log` — build baseline (exit 1)
- `06-system-guidance-excluded-build.log` — build sem `SystemGuidance` (exit 1)
- `07-toast-provider-excluded-build.log` — build sem `ToastProvider` (exit 1)
- `09-final-restored-build.log` — build final com o layout restaurado (exit 1)
- `11-final-type-check.log` — `npm run type-check` passou (exit 0)
- `12-final-lint.log` — `npm run lint` passou, só warnings pré-existentes (exit 0)
- `13-radix-context-resolution.log` — todas as cópias de Radix context resolvem para 1.1.0
- `C1-SUMMARY.md` — resumo da isolação executada

Stack recortado de `09-final-restored-build.log` (linhas 28-46):

```
TypeError: Cannot read properties of null (reading 'useContext')
    at t.useContext (…\node_modules\next\dist\compiled\next-server\app-page.runtime.prod.js:12:109421)
    at d (…\frontend\.next\server\chunks\4922.js:59:25940)
    at p (…\frontend\.next\server\chunks\4922.js:59:17842)
    at au (…\node_modules\next\dist\compiled\next-server\app-page.runtime.dev.js:35:10446)
    at aw (…\node_modules\next\dist\compiled\next-server\app-page.runtime.dev.js:35:16908)
    at a_ (…\node_modules\next\dist\compiled\next-server\app-page.runtime.dev.js:35:49776)
    at ab (…\node_modules\next\dist\compiled\next-server\app-page.runtime.dev.js:35:11808)
  digest: '2822196994'
```

**Observação factual sobre esse stack:** o frame que estoura vem de
`app-page.runtime.prod.js`, enquanto os frames do renderer imediatamente abaixo
(`au`, `aw`, `a_`, `ab`) vêm de `app-page.runtime.dev.js`. Os dois runtimes aparecem
no mesmo stack.

**Frames do chunk da aplicação:** `.next/server/chunks/4922.js`, frames `d` e `p`. O chunk
não tem source map, então não há atribuição a arquivo:linha do repositório. A inspeção do
chunk restaurado registrada no `C1-SUMMARY.md` indica que o frame `d` corresponde a
`useContext(PathnameContext)` e o chamador `p` a `usePathname()`, ambos código interno do
App Router do Next.

**Isolações já executadas (ambas negativas):**
- Remover `SystemGuidance` do RootLayout → erro `useContext` persistiu igual.
- Remover `ToastProvider` do RootLayout → erro `useContext` persistiu, e além dele
  surgiram erros adicionais de prerender de `<Html>`.

**Estado do repositório após a investigação:** restaurado. `git diff --exit-code` retornou
0 para `layout.tsx`, `package.json`, `package-lock.json` e `next.config.mjs`. Nenhuma
instrumentação ficou em código-fonte. Nenhuma correção foi aplicada.

Artefatos de análise do pipeline anterior na mesma pasta pai:
`SPEC-20260909_150801-3f7295.md`, `plano-de-correcao-20260909_150801-3f7295.md`,
`diagnostico-20260909_150801-3f7295.md`.

## Janela temporal

Desconhecida pelo dono na abertura da ficha.

**Atualizado após o diagnóstico:** a janela corresponde à existência da linha
`NODE_ENV=development` em `frontend/.env.local` do checkout `dev\Oslo`. Como o arquivo é
gitignored, não há histórico em git que date a introdução. A linha foi propagada de
`frontend/.env.example:46`, versionado.

Referência disponível: o checkout onde o erro foi observado está em `d886630` (2026-09-03),
e a investigação anterior rodou em 2026-09-09.

## Severidade declarada

**p1** (revisada pelo dono em 2026-09-10).

Declarada inicialmente como **p0** sob a premissa de que o deploy de produção estava
bloqueado. O diagnóstico mostrou que `.env.local` é gitignored e não é enviado no deploy,
logo a Vercel nunca recebeu a variável e o build remoto não foi afetado. O impacto é
restrito a builds locais, o que rebaixa a severidade.

## Hipóteses do dono

Nenhuma hipótese própria declarada. O dono trouxe o resultado da investigação anterior,
que descartou `SystemGuidance` e `ToastProvider` como causa e apontou que o hook que
estoura é interno do Next (`usePathname()` / `PathnameContext`), levantando a suspeita de
problema de framework/runtime no Next 14.2.35 em vez de código da aplicação.

A etapa C2 do plano anterior (mexer no override de `@radix-ui/react-context`) foi
deliberadamente **não** executada, por falta de evidência que a justificasse.

**Resultado:** a suspeita de problema de framework não se confirmou, e a decisão de não
executar C2 estava correta — o override de `@radix-ui/react-context` não tem relação com a
causa. O defeito é de configuração de ambiente. Ver DIAGNOSIS.md.
