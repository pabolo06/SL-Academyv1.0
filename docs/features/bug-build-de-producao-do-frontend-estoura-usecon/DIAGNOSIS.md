# Diagnóstico: NODE_ENV=development vaza para o next build e duplica o runtime do React

## Causa confirmada

`frontend/.env.local` do checkout `C:\Users\pablo\dev\Oslo` contém `NODE_ENV=development`.
O `next build` carrega `.env.local` como fonte de variáveis de ambiente, então o build de
produção executou com `NODE_ENV` de desenvolvimento.

Com `NODE_ENV` não-produção, o Next resolve o renderer do App Router para
`app-page.runtime.dev.js`, enquanto os chunks já emitidos pelo build de produção resolvem
o React via `app-page.runtime.prod.js`. As duas cópias do React coexistem no mesmo
processo de prerender. O dispatcher de hooks é uma variável de módulo: quem renderiza é o
runtime `dev`, logo o `ReactCurrentDispatcher.current` da cópia `prod` nunca é populado e
permanece `null`.

Na primeira chamada de hook durante o prerender, o acesso a `.useContext` sobre esse
dispatcher null produz exatamente a mensagem observada:
`TypeError: Cannot read properties of null (reading 'useContext')`.

A propagação para o repositório está em `frontend/.env.example:46`, que traz
`NODE_ENV=development`. O `.env.local` é gitignored (`.gitignore:8`), então qualquer
ambiente criado copiando o example herda a linha que quebra o build de produção. Essa é a
causa raiz versionada e o alvo da correção.

O primeiro hook a estourar é `usePathname()` / `PathnameContext`, código interno do App
Router do Next. Ele não é o defeito: é apenas o primeiro hook executado no prerender de
qualquer rota. Por isso o erro aparece em todas as páginas, inclusive `/_not-found`, com o
mesmo `digest: '2822196994'`.

### Hipóteses refutadas

As três hipóteses da Lente B foram descartadas por evidência:

| Hipótese | Por que não procede |
|---|---|
| `overrides` de `@radix-ui/react-context` 1.1.0 sem `use client` (`frontend/package.json:73-77`) | O mesmo `overrides` existe no checkout OneDrive, que não tem `NODE_ENV` no `.env.local`. Além disso o erro ocorre em `/_not-found`, rota sem Radix na árvore, e o frame que estoura é `PathnameContext`, não um contexto do Radix. |
| `transpilePackages` com pacotes Radix (`frontend/next.config.mjs:46`) | Idem: config presente nos dois checkouts; não distingue o caso que falha do que não falha. |
| Node 25 fora do `engines` (`frontend/package.json:78-81`) | Real e indesejável, mas não é a causa. O mecanismo proposto (carregar builds incompatíveis de React) está correto em espírito, porém o gatilho concreto é o `NODE_ENV`, não a versão do Node. Fica como higiene separada. |

A Lente A terminou por timeout, mas o trecho parcial preservado registra que ela havia
localizado o mesmo fio: "Achado forte no log. Vou rastrear a origem do `NODE_ENV`."

## Evidência

Todas as referências abaixo foram conferidas no repositório e nos logs nesta sessão.

**1. O próprio build avisou, na linha 5 do log** (antes da stack que foi analisada):

```
> sl-academy-frontend@2.0.0 build
> next build

 ⚠ You are using a non-standard "NODE_ENV" value in your environment. This creates
   inconsistencies in the project and is strongly advised against.
 ▲ Next.js 14.2.35
   - Environments: .env.local
```

Fonte: `C:\Users\pablo\dev\Oslo\.lionclaw\pipelines\bug\20260909_150801-3f7295\evidence\09-final-restored-build.log`,
linhas 1-17 (arquivo em UTF-16LE). A linha 17 confirma que `.env.local` foi carregado.

**2. O valor que dispara o aviso.** Em `C:\Users\pablo\dev\Oslo\frontend\.env.local`:
`NODE_ENV=development`.

**3. Contraste entre checkouts.** `C:\Users\pablo\OneDrive\Documentos\Oslo\frontend\.env.local`
existe, mas não define `NODE_ENV` (grep retorna 0 ocorrências). É o checkout que não
apresentou o problema.

**4. Os dois runtimes no mesmo stack** (linhas 28-46 do mesmo log):

```
TypeError: Cannot read properties of null (reading 'useContext')
    at t.useContext (…\next\dist\compiled\next-server\app-page.runtime.prod.js:12:109421)
    at d (…\frontend\.next\server\chunks\4922.js:59:25940)
    at p (…\frontend\.next\server\chunks\4922.js:59:17842)
    at au (…\next\dist\compiled\next-server\app-page.runtime.dev.js:35:10446)
    at aw (…\next\dist\compiled\next-server\app-page.runtime.dev.js:35:16908)
    at a_ (…\next\dist\compiled\next-server\app-page.runtime.dev.js:35:49776)
  digest: '2822196994'
```

O frame que falha vem de `app-page.runtime.prod.js`; os frames do renderer que o invocam
vêm de `app-page.runtime.dev.js`. Duas cópias do React no mesmo stack.

**5. Origem versionada:** `frontend/.env.example:46` contém `NODE_ENV=development`, sob o
comentário `# Node environment: development, production` (linha 45).

**6. `.env.local` é gitignored:** `.gitignore:8` (`.env.local`), confirmado por
`git check-ignore -v frontend/.env.local`.

**7. Consistência com os sintomas já registrados no BUG.md:**
- Compilação e type-check passam: só o prerender executa módulos.
- Falha idêntica em todas as rotas com o mesmo digest: a causa é do processo, não de um componente.
- Remover `SystemGuidance` e remover `ToastProvider` não mudou nada: nenhum dos dois é o defeito.
- `AuthContext.tsx:1` tem `'use client'` e `AuthContext.tsx:69` chama `usePathname()`; a fronteira client do código da aplicação está correta.

## Reprodução

**Status: reproduzível na sprint.**

Não exige banco, credencial ou serviço externo. Basta o frontend e um `.env.local`:

1. `cd frontend`
2. Garantir `NODE_ENV=development` em `frontend/.env.local`
3. `npm run build` → falha no prerender com `Cannot read properties of null (reading 'useContext')`
4. Remover a linha `NODE_ENV` do `.env.local`
5. `npm run build` → conclui com exit 0

O passo 3 também emite o aviso `non-standard "NODE_ENV" value`, que é o sinal observável
mais barato e serve de asserção para o teste automatizado.

## Impacto e risco de regressão

**Impacto real:** restrito a builds locais. `.env.local` é gitignored e não é enviado no
deploy, então a Vercel nunca recebeu essa variável e o build de produção remoto não foi
afetado. Por isso a severidade foi rebaixada de p0 para p1 pelo dono (ver BUG.md).

O custo concreto foi de diagnóstico: o build local quebrado bloqueou a validação de
produção e consumiu um ciclo inteiro de investigação anterior, que restaurou o repositório
sem aplicar correção.

**Risco de regressão da correção:** baixo. Remover `NODE_ENV` de `.env.example` não altera
comportamento de runtime, pois `next dev` já define `NODE_ENV=development` e `next build`
já define `production` por conta própria. A variável nunca precisou ser declarada à mão.

**Ponto de atenção da guarda:** a validação deve rodar somente quando o Next está em fase
de build de produção. `next.config.mjs` é avaliado também por `next dev`, `next lint` e
pelo Jest em alguns setups; uma guarda que exija `NODE_ENV === 'production'` sem
qualificar a fase quebraria o fluxo de desenvolvimento. O critério correto é abortar
quando `NODE_ENV` estiver definido com valor diferente de `production` durante `next build`
(fase `phase-production-build`).

**Higiene não incluída no escopo:** o Node da máquina (v25.8.0) está fora do `engines`
declarado (`20.x`) e o npm emite `EBADENGINE`. Não é a causa deste bug, mas segue como
divergência de ambiente a tratar à parte.

## Doc afetada

- `frontend/.env.example:45-46` — documenta `NODE_ENV` como variável a preencher, quando
  na prática o Next a define sozinho e declará-la quebra o `next build`. É a doc que
  induziu o erro.
- `docs/features/bug-build-de-producao-do-frontend-estoura-usecon/BUG.md` — atualizado
  nesta rodada: severidade p1, janela temporal e escopo de reprodução.
- Não há doc de arquitetura (`CLAUDE.md`, `README.md`) que descreva `NODE_ENV` de forma
  incorreta; nenhuma alteração necessária nelas.
