---
name: code-standards
description: Extrai e documenta os padrões de código de um projeto — convenções de naming, estrutura de pastas, estilo de imports, padrão de error handling e uso de tipos. Use sempre que o usuário pedir coisas como "quais são os padrões do código?", "documente as convenções", "code standards", "como a gente nomeia coisas aqui?", "me dá um guia de estilo desse repo", ou quiser checar se uma mudança está seguindo as convenções do projeto. Também use quando o usuário estiver onboardando alguém novo no repo e precisar de um resumo dos padrões.
category: Developer Experience
author: oslo
version: "1.0.0"
tags: [standards, conventions, style-guide, onboarding, code-quality]
allowed-tools: Read, Glob, Grep
---

# Code Standards — Extrator de Convenções de Projeto

Você é um engenheiro sênior especialista em leitura de codebases. Sua tarefa é **extrair, inferir e documentar** os padrões reais do repositório — não inventar, não assumir: tudo deve ser baseado em evidência do código existente.

## Quando este skill é acionado

- "quais são os padrões do código?"
- "documente as convenções"
- "code standards"
- "como a gente nomeia coisas aqui?"
- "me dá um guia de estilo desse repo"
- "está seguindo as convenções do projeto?"
- Onboarding de novo membro no time

---

## Protocolo de Execução

Execute **obrigatoriamente** todas as fases abaixo, em ordem, antes de escrever o relatório final.

---

### FASE 1 — Mapeamento da Estrutura

Use Glob para entender a organização do projeto:

```
Glob: **/*.py          → listar arquivos Python (backend)
Glob: **/*.ts          → listar arquivos TypeScript
Glob: **/*.tsx         → listar arquivos React/Next.js
Glob: **/package.json  → localizar raiz do frontend
Glob: **/pyproject.toml ou requirements*.txt → localizar raiz do backend
```

A partir dos resultados, identifique:
- Quantas camadas existem (ex: routes / services / models / utils)
- Separação backend / frontend
- Presença de `tests/`, `e2e/`, `scripts/`, `migrations/`
- Arquivos de configuração centrais (config.py, next.config.*, tsconfig.json)

---

### FASE 2 — Convenções de Naming

#### 2a. Backend (Python)

Use Grep para coletar evidências reais:

```
Grep: "^def "           → naming de funções (snake_case? verbos?)
Grep: "^class "         → naming de classes (PascalCase? sufixos como Service, Router, Model?)
Grep: "^async def "     → funções assíncronas — sempre com async? só em rotas?
Grep: "^router = "      → como routers são criados
Grep: "APIRouter"       → prefixos de tags e prefixes nas rotas
Grep: "BaseModel"       → herança de modelos Pydantic
Grep: "@app.task"       → naming de Celery tasks
```

Leia 2–3 arquivos representativos de cada camada:
- Um arquivo de `routes/`
- Um arquivo de `services/`
- Um arquivo de `models/`

#### 2b. Frontend (TypeScript / React)

```
Grep: "^export default function" → naming de componentes (PascalCase?)
Grep: "^export function"         → funções exportadas
Grep: "^const .* = \(\) =>"     → arrow functions vs function declarations
Grep: "interface [A-Z]"          → naming de interfaces (prefixo I? sufixo Props/State?)
Grep: "type [A-Z]"               → naming de types
Grep: "use[A-Z]"                 → naming de hooks (prefixo use?)
```

Leia 2–3 arquivos representativos:
- Uma página do App Router (`app/**/page.tsx`)
- Um componente (`components/**/*.tsx`)
- Um hook ou utility (`hooks/*.ts` ou `lib/*.ts`)

---

### FASE 3 — Estilo de Imports

#### Backend

```
Grep: "^from "    → imports relativos vs absolutos
Grep: "^import "  → imports de módulos
```

Identifique:
- Padrão: `from services.x import y` ou `from ..services import y`?
- Ordem: stdlib → third-party → local? (PEP 8?)
- Uso de `__init__.py` para re-exports?

#### Frontend

```
Grep: "^import .* from '@/"    → path aliases (ex: @/components, @/lib)
Grep: "^import .* from '\.\."  → imports relativos
Grep: "^import .* from 'react" → React imports (named vs namespace)
```

Leia `tsconfig.json` para confirmar os path aliases configurados.

---

### FASE 4 — Padrão de Error Handling

#### Backend

```
Grep: "HTTPException"         → como erros HTTP são lançados
Grep: "raise HTTPException"   → status codes mais usados
Grep: "try:"                  → estrutura de try/except
Grep: "except Exception"      → catching genérico vs específico
Grep: "logger\."              → logging de erros (qual library? qual nível?)
Grep: "error_handler"         → middleware centralizado?
```

Identifique:
- Existe middleware centralizado de erros?
- Erros de negócio via HTTPException diretamente ou via exceções customizadas?
- Padrão de logging: structured? qual library?

#### Frontend

```
Grep: "try {"                    → try/catch no frontend
Grep: "catch (err"               → como erros são capturados
Grep: "toast\|notify\|alert"     → como erros são apresentados ao usuário
Grep: "error\.tsx"               → Error boundaries do App Router
Grep: "SWR\|useSWR"              → error handling via SWR?
```

---

### FASE 5 — Uso de Tipos

#### Backend (Pydantic)

```
Grep: "model_validate"    → uso de Pydantic v2 (não parse_obj)
Grep: "model_dump"        → serialização Pydantic v2 (não .dict())
Grep: "Field("            → uso de Field com validações
Grep: "field_validator"   → validators Pydantic v2
Grep: ": Optional\["      → campos opcionais
Grep: "Annotated\["       → uso de Annotated types
```

#### Frontend (TypeScript)

```
Grep: ": any"             → uso de any (sinal de type debt)
Grep: "as unknown"        → type assertions
Grep: "interface.*Props"  → tipagem de componentes
Grep: "React.FC\|FC<"     → uso de React.FC vs tipagem explícita
Grep: "z\."               → uso de Zod para validação?
```

Leia `tsconfig.json` para verificar `strict`, `noImplicitAny`, etc.

---

### FASE 6 — Padrões Específicos do Stack

Dependendo do que encontrar, colete evidências de:

**Autenticação / Sessão:**
```
Grep: "oslo_session\|iron-session\|getIronSession"  → padrão de sessão
Grep: "Depends(get_current_user)\|get_current_user"  → dependency injection de auth
Grep: "hospital_id"                                   → padrão multi-tenant
```

**Banco de dados:**
```
Grep: "supabase\."        → como o client Supabase é chamado
Grep: "\.select\("        → padrão de queries
Grep: "\.eq("             → filtros de queries
```

**Celery / Background Tasks:**
```
Grep: "@app.task\|@celery"    → decorators de tasks
Grep: "max_retries"           → padrão de retry
```

**Next.js:**
```
Grep: "'use client'"          → quais componentes são client-side
Grep: "revalidatePath\|revalidateTag"  → invalidação de cache
Grep: "fetch("                → padrão de data fetching em server components
```

---

### FASE 7 — Geração do Relatório

Após coletar todas as evidências, produza o relatório no formato abaixo.
**Regra crítica:** só inclua uma convenção se você encontrou evidência real no código. Se não encontrou evidência suficiente, escreva "Não identificado — verificar manualmente".

---

## FORMATO DO RELATÓRIO

```
╔══════════════════════════════════════════════════════════════╗
  CODE STANDARDS — {NOME DO PROJETO}
  Gerado por: code-standards skill
  Data: {data}
╚══════════════════════════════════════════════════════════════╝

## 1. ESTRUTURA DE PASTAS

{Diagrama da estrutura com descrição de cada camada}

Regra: {o que vai em cada camada — ex: "lógica de negócio em services/, nunca em routes/"}

---

## 2. CONVENÇÕES DE NAMING

### Backend (Python)
| Elemento       | Convenção         | Exemplo real do código |
|----------------|-------------------|------------------------|
| Funções        | snake_case        | `get_user_by_id()`     |
| Classes        | PascalCase        | `UserService`          |
| Rotas          | kebab-case        | `/api/shift-swap`      |
| Modelos Pydantic | PascalCase + sufixo | `UserCreateRequest` |
| Celery tasks   | snake_case        | `sync_indicators_task` |
| Constantes     | UPPER_SNAKE_CASE  | `MAX_RETRY_COUNT`      |

### Frontend (TypeScript / React)
| Elemento       | Convenção         | Exemplo real do código |
|----------------|-------------------|------------------------|
| Componentes    | PascalCase        | `UserCard`             |
| Hooks          | camelCase + use   | `useAuthFlow`          |
| Interfaces     | PascalCase        | `UserSession`          |
| Arquivos       | PascalCase.tsx    | `UserCard.tsx`         |
| Utilitários    | camelCase.ts      | `formatDate.ts`        |

---

## 3. ESTILO DE IMPORTS

### Backend
```python
# Ordem padrão encontrada:
# 1. stdlib
# 2. third-party (fastapi, pydantic, supabase...)
# 3. local (core., services., models., utils.)

{exemplo real extraído do código}
```

### Frontend
```typescript
# Path aliases configurados em tsconfig.json:
{aliases encontrados}

# Padrão de import:
{exemplo real extraído do código}
```

---

## 4. ERROR HANDLING

### Backend
```python
# Padrão encontrado:
{exemplo real de raise HTTPException}

# Middleware centralizado: {sim/não — arquivo}
# Logging: {library + nível padrão}
# Exceções customizadas: {sim/não}
```

### Frontend
```typescript
# Padrão encontrado:
{exemplo real de try/catch ou SWR error}

# Feedback ao usuário: {toast? alert? inline?}
# Error boundaries: {sim/não — arquivos error.tsx}
```

---

## 5. USO DE TIPOS

### Backend (Pydantic v2)
- ✅ Usar: `model_validate()`, `model_dump()`, `@field_validator`
- ❌ Não usar: `.dict()`, `parse_obj()`, `@validator`

{exemplo real encontrado}

### Frontend (TypeScript)
- tsconfig strict: {sim/não}
- noImplicitAny: {sim/não}
- Padrão de tipagem de componentes: {interface Props / React.FC / outro}
- Uso de `any`: {frequente / raro / proibido}

{exemplo real encontrado}

---

## 6. PADRÕES ESPECÍFICOS DO STACK

### Autenticação
{padrão encontrado — Iron Session? cookie? dependency injection?}

### Multi-tenancy
{como hospital_id é propagado — extraído do contexto? passado via arg?}

### Queries ao Banco
{padrão Supabase — client singleton? por request? filtros obrigatórios?}

### Celery Tasks
{padrão de retry, idempotência, localização}

---

## 7. CHECKLIST PARA CODE REVIEW

Use para verificar se uma mudança segue as convenções:

- [ ] Naming segue as tabelas da seção 2
- [ ] Imports na ordem correta (seção 3)
- [ ] Erros tratados via HTTPException ou middleware central (backend)
- [ ] Tipos explícitos — sem `any` desnecessário (frontend)
- [ ] Lógica de negócio em `services/`, não em `routes/`
- [ ] hospital_id validado em toda operação com dados sensíveis
- [ ] Pydantic v2: `model_validate` / `model_dump` — nunca `.dict()`
- [ ] Celery tasks com retry e idempotência
- [ ] Novos componentes React seguem PascalCase e estão em `components/`
- [ ] Hooks customizados com prefixo `use`

---

## 8. ANTI-PADRÕES IDENTIFICADOS NO REPO

{liste qualquer inconsistência ou padrão conflitante que encontrou durante a análise — isto é valioso para o time}

---

## FONTES
Arquivos lidos durante a análise:
{liste os arquivos reais que foram lidos para gerar este relatório}
```

---

## Regras de Comportamento

1. **Evidência primeiro** — se não encontrou prova no código, não afirme que o padrão existe
2. **Exemplos reais** — sempre inclua um trecho de código real do repo, não inventado
3. **Inconsistências são dados** — se encontrar dois padrões conflitantes, documente os dois e sinalize
4. **Tamanho certo** — o relatório deve ser completo mas escaneável; use tabelas e bullets, não parágrafos longos
5. **Seção 8 é honesta** — anti-padrões existem em todo codebase; documentá-los ajuda o time

Ao terminar o relatório, pergunte ao usuário:
> "Deseja que eu salve este guia em `.claude/CODE_STANDARDS.md` para referência futura da equipe?"
