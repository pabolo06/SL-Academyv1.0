# Rastreio — Build de produção do frontend estoura useContext null no prerender

## Lente A — evidência → código

Lente indisponível: child bug-tracer-evidence terminou em timeout: [subagent 'bug-tracer-evidence' interrompido por timeout de inatividade (20min sem sinal); parcial abaixo]

I'll start by reading the key config files and evidence.

Achado forte no log. Vou rastrear a origem do `NODE_ENV`. — /resume re-roda a fase (§9)

## Lente B — sintoma → código

1. **overrides fixa @radix-ui/react-context em 1.1.0, versão cujo dist não tem "use client"** (`frontend:deps:radix-context-override-sem-use-client`, frontend/package.json:73-77, confiança high)
   - Mecanismo: O overrides força @radix-ui/react-context 1.1.0 enquanto react-toast/dialog/select/tabs/dropdown-menu declaram dependência de 1.1.2. Isso gera 9 cópias aninhadas de react-context@1.1.0 (confirmado em node_modules e no package-lock). O dist da 1.1.0 NÃO tem a diretiva "use client" (grep retorna 0 ocorrências) e chama React.createContext e React.useContext no topo do módulo. Como o pacote também est
   - Evidência: "overrides": {
    "react": "18.3.1",
    "react-dom": "18.3.1",
    "@radix-ui/react-context": "1.1.0"
  }
   - Evidência: node_modules/@radix-ui/react-toast/node_modules/@radix-ui/react-context/package.json: "version": "1.1.0"
   - Evidência: grep 'use client' em node_modules/@radix-ui/react-toast/node_modules/@radix-ui/react-context/dist -> Found 0 total occurrences across 0 files
   - Evidência: react-context@1.1.0 dist/index.mjs: import * as React from "react"; ... const Context = React.createContext(defaultContext); ... const context = React.useContext(Context);
   - Evidência: package-lock.json:1783 "@radix-ui/react-context": "1.1.2"  (dependência declarada pelos pacotes Radix, sobrescrita para 1.1.0)
   - Evidência: app/layout.tsx:39 <body className="font-sans"><AuthProvider><ToastProvider>...</ToastProvider></AuthProvider></body>
   - Evidência: components/Toast.tsx:8 import * as ToastPrimitive from '@radix-ui/react-toast';
   - Correção sugerida: Remover a entrada "@radix-ui/react-context": "1.1.0" de overrides (deixar o npm resolver 1.1.2, que traz "use client" no dist), apagar node_modules e regenerar o package-lock.
2. **transpilePackages recompila pacotes Radix já pré-buildados e desfaz a fronteira client** (`frontend:next-config:transpile-packages-radix`, frontend/next.config.mjs:46, confiança medium)
   - Mecanismo: Os pacotes Radix já são publicados compilados e com "use client" na primeira linha do dist (react-toast/dist/index.mjs). Colocá-los em transpilePackages faz o Next tratá-los como código de primeira parte e recompilá-los nas duas camadas (RSC e client). Para qualquer módulo dessa árvore que não carregue a diretiva - caso de react-context 1.1.0 - a fronteira client se perde e os hooks passam a ser a
   - Evidência: next.config.mjs:46 transpilePackages: ['@radix-ui/react-context', '@radix-ui/react-dialog', '@radix-ui/react-dropdown-menu', '@radix-ui/react-select', '@radix-ui/react-tabs', '@radix-ui/react-toast'],
   - Evidência: node_modules/@radix-ui/react-toast/dist/index.mjs:1 "use client";
   - Evidência: node_modules/@radix-ui/react-toast/package.json: "main": "./dist/index.js", "module": "./dist/index.mjs"
   - Evidência: Glob frontend/node_modules/@radix-ui/*/node_modules/@radix-ui/react-context/package.json -> 9 cópias (popper, select, tabs, dropdown-menu, menu, toast, dialog, roving-focus, collection)
   - Correção sugerida: Remover transpilePackages do next.config.mjs (os pacotes Radix não precisam ser transpilados no Next 14) e revalidar o build.
3. **Build rodando em Node 25 enquanto o projeto declara engines 20.x/24.x** (`frontend:runtime:node-fora-do-engines`, frontend/package.json:78-81, confiança low)
   - Mecanismo: O runtime da máquina (Node 25.8.0) está fora do engines declarado, e o npm emitiu EBADENGINE na instalação. Next 14.2.35 não suporta Node 25; nesse cenário a resolução de condições de export ("react-server" vs default) e o worker de static generation podem carregar builds incompatíveis de react, produzindo dispatcher null na fase de prerender - exatamente a única fase que executa módulos. Não cons
   - Evidência: "engines": {
    "node": "20.x",
    "npm": ">=9.0.0"
  }
   - Evidência: "next": "14.2.35", "react": "18.3.1", "react-dom": "18.3.1"
   - Correção sugerida: Repetir o build com Node 20.x (nvm/volta) antes de qualquer outra mudança, para separar causa de ambiente de causa de dependência.

Onde procurou:
- frontend/app/layout.tsx (cadeia de providers montada em todas as rotas)
- frontend/components/Toast.tsx, frontend/lib/contexts/AuthContext.tsx, frontend/components/SystemGuidance.tsx, frontend/components/InviteHashRedirect.tsx - todos com 'use client' na linha 1, descartada fronteira quebrada no código do app
- grep '^use client' em frontend/app (40 arquivos) cruzado com glob frontend/app/**/*.tsx (51 arquivos) para achar Server Components suspeitos
- frontend/app/manager/dashboard/page.tsx e frontend/app/login/LeftPanel.tsx - Server Components sem hooks, descartados
- frontend/next.config.mjs (transpilePackages, reactStrictMode, env, images)
- frontend/package.json (dependencies, overrides, engines)
- frontend/package-lock.json (entradas de react, react-dom e @radix-ui/react-context)
- node_modules: ausência de cópia hoisted de @radix-ui/react-context, 9 cópias aninhadas 1.1.0, grep de 'use client' nos dists de react-toast e react-context
- Glob por frontend/instrumentation.ts, app/not-found.tsx, app/global-error.tsx, app/error.tsx - inexistentes (só middleware.ts)
- Glob por cópias duplicadas de react em node_modules aninhados - nenhuma encontrada

## Matriz de concordância

Veredito: **divergent**

| causa | arquivo | lente |
|---|---|---|
| frontend:deps:radix-context-override-sem-use-client | frontend/package.json:73-77 | só B |
| frontend:next-config:transpile-packages-radix | frontend/next.config.mjs:46 | só B |
| frontend:runtime:node-fora-do-engines | frontend/package.json:78-81 | só B |

## Lacunas declaradas

- [B] Só pude ler o checkout ativo (OneDrive, HEAD 4726cf3). O bug foi observado no checkout C:/Users/pablo/dev/Oslo, cujo next.config.mjs e package-lock.json diferem: preciso confirmar que lá o overrides de @radix-ui/react-context 1.1.0 e o transpilePackages estão iguais (a ficha indica que sim) e qual react-context foi de fato instalado.
- [B] Não tenho o stack trace completo do build (só a mensagem e o digest); saber se o frame aponta para um chunk de @radix-ui/react-context confirmaria a hipótese 1 de imediato.
- [B] A ficha menciona duas variantes de composição do RootLayout testadas, mas não diz se alguma removeu o ToastProvider. Se nenhuma removeu, a cadeia Radix continua presente nas 4 execuções e a hipótese 1 segue de pé; se alguma removeu e ainda falhou, o peso migra para a hipótese 3 (Node).
- [B] Não executei nem inspecionei .next/: não posso verificar em qual camada (rsc/ssr) o módulo react-context foi emitido.

## Rodada

- 1/3
- 2026-09-09T20:17:13.269Z
