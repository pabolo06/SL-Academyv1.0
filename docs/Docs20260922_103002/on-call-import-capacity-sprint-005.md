# Sprint 005 — capacidade da importação de sobreaviso

Data: 2026-10-07. Resultado: **manter o teto de 5.000 linhas** nos limites medidos abaixo.

## Ambiente e método

- Supabase CLI local em cópia temporária fora do OneDrive, PostgreSQL 17.6, Docker 29.8.1; máquina Intel Core i5-13420H, 15,7 GiB RAM.
- Migrations locais até 070 presentes; o volume local também já registrava a 071 de privilégios, ausente do repositório antes desta sprint. Seu SQL foi versionado em `supabase/migrations/071_on_call_authenticated_table_privileges.sql` para reproduzir o ambiente em banco limpo. `on_call_assignments` com RLS e `validate_on_call_assignment_tenant_trigger` ativos. Teste automatizado: `backend/tests/test_on_call_import_rls_integration.py`, executado com `ON_CALL_IMPORT_INTEGRATION_DOCKER_CONTAINER=supabase_db_Oslo`.
- CSV e XLSX de 5.000 linhas válidas com uma especialidade e um contato do mesmo hospital. Cada execução criou hospital, gestor e referências exclusivos, chamou `OnCallImportService.preview` e `confirm` com cliente PostgREST autenticado por JWT desse gestor e removeu os dados de teste ao final.
- `t_insert` mede a chamada real de `on_call_assignments.insert(...).execute()` sob RLS. `t_confirm` mede a confirmação inteira, incluindo reparse, resolução de referências, reserva RPC, insert e conclusão da idempotência. XLSX inclui a segunda passagem de detecção de fórmulas.
- O teste RLS confirmou leitura restrita ao hospital, insert próprio permitido, insert entre hospitais negado, rollback integral de lote misto e RPC de idempotência negando escopo de outro hospital. A fixture inteira foi revertida por `ROLLBACK`.

## Medições

| Formato | Prévia | `t_insert` | `t_confirm` | Linhas gravadas |
| --- | ---: | ---: | ---: | ---: |
| CSV, execução 1 | 0,277 s | 0,716 s | 1,038 s | 5.000 |
| CSV, execução 2 | 0,288 s | 0,630 s | 0,957 s | 5.000 |
| XLSX, execução 1 | 0,787 s | 0,541 s | 1,339 s | 5.000 |
| XLSX, execução 2 | 0,790 s | 0,548 s | 1,341 s | 5.000 |

O maior `t_insert` foi 0,716 s, abaixo de 50% do limite operacional configurado de 30 s (15 s). O maior `t_confirm` foi 1,341 s. Pela regra da SPEC, o timeout do cliente deve ser pelo menos `max(2 × 1,341 s, 30 s + 5 s) = 35 s`; o valor versionado é **60 s**.

Foi verificado por consulta somente leitura que o papel `authenticated` tem `statement_timeout=8s` no banco local e no banco de produção `njlosuxvdgfegvraoorj`. Portanto, o limite de 30 s da configuração é uma margem operacional conservadora; **a variável `ON_CALL_IMPORT_EFFECTIVE_INSERT_TIMEOUT_SECONDS` não altera o timeout do PostgreSQL no código atual**. O timeout real da instrução SQL é 8 s nesses dois bancos, abaixo dos 60 s do navegador. RLS e o trigger de isolamento também foram confirmados ativos em produção, sem escrita em produção.

Em produção, a migration 071 foi aplicada em 2026-10-08 via `supabase db push --linked`. O histórico e os privilégios reais de `authenticated` foram conferidos após a aplicação. As onze variáveis de importação do Railway `web` foram configuradas com deploy automático desativado; `NEXT_PUBLIC_ON_CALL_IMPORT_CLIENT_TIMEOUT_MS=60000` foi definido no projeto Vercel `sl-academy` (`prj_3nubMEuGbPS54naYnbmqzeosdW7l`) para produção. O código ainda depende dos commits e pushes feitos pelo dono na interface do LionCode.

## Limites da evidência

A medição chamou o serviço Python e o PostgREST local diretamente. Não incluiu navegador, proxy Next.js, rede Railway↔Supabase, carga concorrente nem dados reais de produção. Assim, ela valida a margem local e a relação entre os timeouts configurados; não garante a mesma latência em produção. Repetir a medição após mudanças no teto, no banco ou na infraestrutura e monitorar a latência da confirmação após o deploy.
