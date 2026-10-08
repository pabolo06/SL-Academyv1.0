# SPEC: Guarda de NODE_ENV no build de producao do frontend

Versao: 1.0
Data: 2026-09-10
Status: draft

Documentos de origem: `BUG.md` (ficha do bug) e `DIAGNOSIS.md` (causa confirmada) nesta
mesma pasta. Esta SPEC corrige exclusivamente a causa descrita em DIAGNOSIS.md, secao
"Causa confirmada".

## 1. Objetivo

Impedir que um valor de `NODE_ENV` diferente de `production` chegue ao `next build` e
duplique o runtime do React, quebrando o prerender com
`Cannot read properties of null (reading 'useContext')`.

A correcao tem duas partes: remover a fonte que propaga o valor errado
(`frontend/.env.example:46`) e adicionar uma guarda que aborta o build com mensagem
explicita quando o valor invalido estiver presente. Hoje o Next apenas emite um aviso
(`non-standard "NODE_ENV" value`) e segue adiante ate falhar 40 linhas depois com um erro
que nao menciona `NODE_ENV`, o que custou um ciclo inteiro de investigacao.

Idioma e convencoes: textos em portugues brasileiro; identifiers de codigo em ingles.

### 1.1 Resultado esperado

- `frontend/.env.example` nao contem mais a chave `NODE_ENV`.
- `npm run build` no frontend aborta com exit code diferente de 0 e mensagem citando `NODE_ENV` quando `NODE_ENV` estiver definido com valor diferente de `production`.
- `npm run build` conclui normalmente quando `NODE_ENV` estiver ausente ou igual a `production`.
- `npm run dev` e `npm run test:ci` seguem funcionando com `NODE_ENV=development`.
- Teste automatizado cobre a causa: falha antes da correcao, passa depois.

### 1.2 Fora de escopo

- Remover ou alterar o `overrides` de `@radix-ui/react-context` em `frontend/package.json:73-77` (refutado em DIAGNOSIS.md).
- Remover ou alterar `transpilePackages` em `frontend/next.config.mjs:46` (refutado em DIAGNOSIS.md).
- Alinhar a versao do Node da maquina ao `engines` declarado (divergencia real, tratada a parte).
- Editar `.env.local` de qualquer checkout: o arquivo e gitignored e local de cada maquina.
- Qualquer alteracao em `frontend/app/layout.tsx` ou nos providers.
- Validar outras variaveis de ambiente alem de `NODE_ENV`.

## 2. Glossario

| Termo | Significado |
|---|---|
| Fase de build | Execucao de `next build`, distinta de `next dev` e da suite de testes |
| Dispatcher | Variavel de modulo do React que aponta a implementacao ativa de hooks |
| Guarda | Verificacao que aborta o processo antes do Next iniciar a compilacao |

## 3. Arquitetura geral

```
npm run build
  |
  +-- prebuild  -> scripts/check-build-env.mjs
  |                  assertProductionBuildEnv(process.env)
  |                  NODE_ENV invalido? -> stderr + process.exit(1)
  |
  +-- build     -> next build   (so executa se a guarda passar)
```

A guarda roda como script `prebuild` do npm, fora do `next.config.mjs`. Essa escolha
mantem a verificacao isolada de `next dev`, `next lint` e do Jest, que tambem avaliam o
`next.config.mjs`, e deixa a logica em uma funcao pura testavel.

### 3.1 Componentes

- `assertProductionBuildEnv`: funcao pura que decide se o ambiente e valido para build.
- `check-build-env.mjs`: wrapper executavel que adapta a funcao ao processo.

### 3.2 Boundaries

A funcao pura nao le `process.env` nem chama `process.exit`; recebe o env por parametro e
lanca erro. Somente o wrapper toca o processo.

## 4. Stack e dependencias

Nenhuma dependencia nova. Node ESM e o Jest ja configurado no frontend.

## 5. Modelo de dados

Nao aplicavel: a correcao nao toca banco, tabela ou migracao.

## 6. Contratos / Interfaces

### 6.1 Tipos request/response por endpoint

Nao aplicavel: a correcao nao cria nem altera endpoint HTTP. O unico contrato e a
assinatura da funcao de guarda, definida em 7.1 e importada pelo wrapper (7.2) e pelo
teste (7.4).

### 6.7 Constantes cross-sprint

| Constante | Define em | Importa em | Valor exemplo |
|---|---|---|---|
| `VALID_BUILD_NODE_ENV` | `frontend/scripts/check-build-env.mjs` (export) | `frontend/__tests__/scripts/check-build-env.test.mjs` | `'production'` |

## 7. Componentes / Modulos

### 7.1 Funcao de guarda

**Arquivo:** `frontend/scripts/check-build-env.mjs` (novo)

**Responsabilidade:** decidir se o `NODE_ENV` recebido permite um build de producao.

**Exports:**

```ts
export const VALID_BUILD_NODE_ENV: 'production'

/** Lanca Error se env.NODE_ENV estiver definido e for diferente de 'production'. */
export function assertProductionBuildEnv(env: Record<string, string | undefined>): void
```

**Comportamento:**

1. Le `env.NODE_ENV`.
2. Se for `undefined` ou string vazia, retorna sem efeito. O `next build` define `production` por conta propria; nao declarar a variavel e o estado correto.
3. Se for igual a `VALID_BUILD_NODE_ENV`, retorna sem efeito.
4. Caso contrario, lanca `Error` cuja mensagem contem a substring `NODE_ENV`, o valor recebido e a instrucao de remover a chave de `frontend/.env.local`.

**Erros:** somente o `Error` do passo 4. A funcao nao captura nem registra nada.

**ESCOPO NEGATIVO:** nao le `process.env`, nao escreve em stdout ou stderr, nao chama
`process.exit`, nao le arquivos `.env`, nao valida nenhuma outra variavel.

### 7.2 Wrapper executavel

**Arquivo:** `frontend/scripts/check-build-env.mjs` (mesmo arquivo, bloco de entrada)

**Responsabilidade:** adaptar a funcao pura ao ciclo de vida do processo.

**Comportamento:**

1. Executa apenas quando o arquivo e invocado diretamente como script, nao quando importado.
2. Chama `assertProductionBuildEnv(process.env)`.
3. Em caso de `Error`, escreve a mensagem em stderr e encerra com `process.exit(1)`.
4. Sem erro, encerra com codigo 0 sem escrever nada.

**ESCOPO NEGATIVO:** nao executa o `next build`, nao altera variaveis de ambiente, nao
corrige o `.env.local` automaticamente.

### 7.3 Ligacao no npm e limpeza do example

**Arquivos:** `frontend/package.json:8`, `frontend/.env.example:45-46`

**Comportamento:**

1. Adicionar script `prebuild` em `frontend/package.json` apontando para `node scripts/check-build-env.mjs`. O npm executa `prebuild` antes de `build` automaticamente.
2. Manter `"build": "next build"` inalterado.
3. Remover a linha `NODE_ENV=development` (`frontend/.env.example:46`) e o comentario que a acompanha (`frontend/.env.example:45`).
4. No lugar, deixar comentario registrando que `NODE_ENV` e definido pelo proprio Next e nao deve ser declarado.

**ESCOPO NEGATIVO:** nao altera os demais scripts de `package.json`, nao remove outras
chaves do `.env.example`, nao toca `.env.production.example` nem `.env.staging.example`,
que declaram `NODE_ENV=production` de forma correta.

### 7.4 Teste da causa

**Arquivo:** `frontend/__tests__/scripts/check-build-env.test.mjs` (novo)

**Responsabilidade:** cobrir a causa confirmada em DIAGNOSIS.md.

**Comportamento:**

1. Caso que reproduz o bug: `assertProductionBuildEnv({ NODE_ENV: 'development' })` lanca `Error` com mensagem contendo `NODE_ENV`.
2. `assertProductionBuildEnv({ NODE_ENV: 'production' })` nao lanca.
3. `assertProductionBuildEnv({})` nao lanca.
4. `assertProductionBuildEnv({ NODE_ENV: '' })` nao lanca.
5. `assertProductionBuildEnv({ NODE_ENV: 'test' })` lanca.

**ESCOPO NEGATIVO:** nao executa `next build` nem cria arquivos `.env`; testa somente a
funcao pura.

## 8. Fluxos / Casos de uso

**Build limpo:** `NODE_ENV` ausente. `prebuild` passa em silencio, `next build` roda e
conclui com exit 0.

**Build com ambiente contaminado:** `.env.local` traz `NODE_ENV=development` exportado no
shell. `prebuild` aborta com exit 1 e mensagem citando `NODE_ENV` e o arquivo a corrigir.
O `next build` nao chega a iniciar, e o erro de `useContext` nao ocorre.

**Observacao sobre o alcance da guarda:** o `prebuild` le `process.env`, portanto pega o
caso em que `NODE_ENV` vem do shell ou do ambiente do CI. O valor lido de `.env.local` e
carregado pelo proprio Next, ja dentro do `next build`, e nao esta em `process.env` no
momento do `prebuild`. Para cobrir essa origem, a guarda tambem deve ler
`frontend/.env.local`, quando o arquivo existir, e aplicar a mesma validacao a chave
`NODE_ENV` encontrada nele. Esse ponto e parte de 7.1 e deve ser implementado junto.

## 9. Tratamento de erros

A guarda tem um unico modo de falha e ele e terminal: ambiente invalido aborta o build.
Nao ha degradacao graciosa, porque prosseguir produz exatamente o defeito que esta SPEC
corrige.

### 9.2 Tabela statusCode para error code

Nao ha superficie HTTP nesta correcao. A tabela equivalente e de exit codes do processo:

| Exit code | Error code | Casos |
|---|---|---|
| 0 | none | `NODE_ENV` ausente, vazio ou igual a `production` |
| 1 | invalid_node_env | `NODE_ENV` definido com valor diferente de `production` na fase de build |

Nao ha outro exit code. Falha inesperada do proprio script propaga a excecao do Node.

## 11. Seguranca / Permissoes

A guarda le `frontend/.env.local` apenas para inspecionar a chave `NODE_ENV`. E proibido
imprimir qualquer outra chave ou valor do arquivo em stdout ou stderr: o arquivo contem
credenciais. A mensagem de erro cita somente o nome `NODE_ENV` e o valor invalido dele.

## Criterios de aceite

1. **Teste que cobre a causa (falha antes, passa depois):** `frontend/__tests__/scripts/check-build-env.test.mjs` falha na arvore atual (o modulo `scripts/check-build-env.mjs` nao existe) e passa apos a implementacao de 7.1.
2. `grep -c NODE_ENV frontend/.env.example` retorna 0.
3. Com `NODE_ENV=development` no ambiente, `npm run build` no frontend termina com exit code 1 e a saida contem a substring `NODE_ENV`.
4. Com `NODE_ENV` ausente, `npm run build` no frontend termina com exit code 0 e gera as paginas estaticas sem o erro `Cannot read properties of null (reading 'useContext')`.
5. `npm run test:ci` no frontend continua passando nos suites que ja passavam antes da mudanca.
6. `npx tsc --noEmit` continua com exit 0.
7. A saida da guarda nao contem nenhum valor de variavel de ambiente alem do proprio `NODE_ENV`.

## 14. Plano de sprints

| Sprint | Tema | Features esperadas | dependsOn |
|---|---|---|---|
| 1 | Guarda de NODE_ENV e limpeza do example | 4 features: 7.1 funcao de guarda, 7.2 wrapper, 7.3 ligacao npm e limpeza do example, 7.4 teste da causa | nenhuma |

Sprint unica. Ranges desta SPEC cobertos: 7.1 a 7.4, criterios de aceite e 9.2.

Esta correcao e um bugfix pontual, nao um refactor: uma sprint, um arquivo novo, duas
linhas removidas de `.env.example` e um script adicionado em `package.json`.
