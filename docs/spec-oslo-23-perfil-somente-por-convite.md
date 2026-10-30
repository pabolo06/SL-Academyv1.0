# SPEC OSLO-23: perfil só pelo convite (o banco para de confiar nos dados do cadastro)

Data: 2026-10-30 · Versão: 1.1 · Severidade: S1/Crítica · Status: **aprovada pelo Pablo em 2026-10-30** (R1 a R8 ok, Q1 decidida)

## Contexto (evidência coletada só lendo, nenhuma conta criada)

- Em produção, a função `public.handle_new_user()` roda a cada usuário novo do Supabase Auth (gatilho `on_auth_user_created`, `AFTER INSERT ON auth.users`) e cria o perfil copiando `role`, `hospital_id` e `is_focal_point` de `raw_user_meta_data`.
- Esses metadados são escritos por quem se cadastra: o cadastro público (`/auth/v1/signup`) grava o campo `data` enviado pelo cliente.
- Resultado: qualquer pessoa com um `hospital_id` podia se cadastrar como `manager`, confirmar o próprio e-mail e entrar pelo login de gestor (o login não exige convite).
- **Mitigação já aplicada em 2026-10-30:** cadastro público desligado (`disable_signup=true`, conferido em produção). A brecha volta se alguém religar o cadastro, ativar login social ou criar usuário por outro caminho.

O que torna a correção simples:

- O Oslo só cria usuário por **um** caminho: o convite do gestor (`backend/api/routes/admin.py`, `POST /api/admin/users/invite`).
- Depois do `generate_link`, esse mesmo endpoint **já grava o perfil sozinho**, com a chave de serviço, depois de checar o hospital do gestor (`profiles.upsert(... hospital_id do gestor, role do pedido ...)`).
- A proteção da migration 038 só barra quem tem login de usuário (`auth.uid()`); a chave de serviço passa.
- Nenhum código do frontend ou backend lê `user_metadata`. Reconvite e reenvio de convite agem sobre usuários existentes e gravam o perfil direto (não dependem do gatilho).
- O script de dev `backend/scripts/create_test_users.sql` grava o perfil explicitamente (não depende do gatilho).

Conclusão: **o gatilho não é necessário para nenhum fluxo legítimo; hoje ele só serve à brecha.**

## Regras

**R1. A função do gatilho deixa de criar perfil.**
Nova migration `supabase/migrations/072_handle_new_user_ignores_signup_metadata.sql` troca o corpo de `public.handle_new_user()` por um que só faz `RETURN NEW` (mantém `SECURITY DEFINER`, `search_path` fixo e as permissões já revogadas; `CREATE OR REPLACE` preserva grants).
O gatilho em `auth.users` continua existindo, mas não faz nada. Não mexemos no schema `auth` (o Supabase restringe alterações lá).

**R2. Perfil nasce só pelo backend, no convite.**
Sem mudança de comportamento: o `upsert` do convite passa a **inserir** o perfil (antes ele atualizava o que o gatilho tinha criado). Papel e hospital vêm do gestor autenticado e do pedido validado, nunca do cadastro.

**R3. Tirar `role` e `hospital_id` dos metadados enviados no convite.**
Ficam inertes depois de R1; removê-los evita que alguém volte a confiar neles no futuro. Mantém `full_name`.

**R4. Usuário criado fora do convite fica sem perfil e não entra.**
Cadastro público religado, login social ou "Add user" no painel do Supabase criam o usuário no Auth, mas sem perfil: o login responde "perfil não encontrado" (comportamento atual do login para quem não tem perfil). Esse é o comportamento desejado.

**R5. Testes.**
- Backend: teste novo do convite (hoje sem cobertura): sem perfil prévio o `upsert` cria o perfil com o hospital do gestor e o papel do pedido; os metadados enviados ao Supabase não carregam `role` nem `hospital_id`; o bloqueio de reatribuição entre hospitais continua.
- Banco, em sandbox com Supabase local (`supabase start`, Auth e Postgres reais):
  1. as 72 migrations aplicam do zero;
  2. cadastro público com `data={role: manager, hospital_id: X}` → usuário criado **sem** perfil;
  3. convite via `generate_link` + o `upsert` do backend → perfil correto;
  4. a função em produção, depois de aplicada, aparece no catálogo como `RETURN NEW`.

**R6. Publicação.**
- Migration: `supabase db push --linked` (alteração remota: só com autorização explícita do Pablo).
- Backend (R3 + teste): commit/push como nos cards anteriores. Ordem indiferente: com a migration aplicada antes ou depois, o convite continua criando o perfil pelo `upsert`.
- Conferência pós: catálogo da função em produção; opcional, um convite de teste do Pablo para um e-mail dele.

**R7. Volta atrás (rollback).**
Recriar o corpo anterior da função (o de `003_triggers.sql`, com `SET search_path = public, pg_catalog`) numa migration nova. Não há dado a migrar em nenhum sentido.

**R8. Fora do escopo.**
Apagar o gatilho; tabela de convites; religar o cadastro público; senha e e-mail das contas de teste (OSLO-43).

## Questões

**Q1. Apagar o gatilho de vez ou só deixá-lo sem efeito?** DECIDIDA (D1): só deixar sem efeito. Já coberto por R1 (o gatilho continua existindo e só faz `RETURN NEW`) e R8 (apagar o gatilho fica fora do escopo).

## Decisões do dono

- **D1 (2026-10-30):** Q1 → deixar o gatilho sem efeito, sem apagar.

## Changelog

- **1.1 (2026-10-30):** Pablo aprovou R1 a R8 sem ajustes; Q1 decidida (D1).
- **1.0 (2026-10-30):** versão inicial.
