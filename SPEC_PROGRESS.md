# SPEC_PROGRESS - segurança oslo

## Status: 5/12 sprints concluidas
Ultima atualizacao: 2026-05-25T13:46:39.327Z

---

## Sprint 002 - CRITICO-001: Eliminar Fallback Service-Role em get_db [CONCLUIDA]
- CRITICO-001: get_db lança 401 sem token + criar get_admin_db(): Modificar get_db() para lançar HTTPException(401) quando não há token JWT. Criar função separada get_admin_db() que retorna explicitamente o client service-role, para uso exclusivo em rotas admin/tasks de sistema.

## Sprint 003 - Concorrência: Lock Atômico no Swap + IdempotencyService [CONCLUIDA]
- CRITICO-002: Lock atômico na aprovação de swap de plantão: Substituir o padrão check-then-execute por UPDATE atômico com WHERE status = 'PENDING_MANAGER' RETURNING *. Os updates de shift_swap_requests e schedule_slots devem ocorrer na mesma transação.
- ALTO-007: IdempotencyService com operação atômica: Adicionar constraint UNIQUE(idempotency_key, endpoint) na tabela idempotency_logs e refatorar check_and_execute para usar INSERT ON CONFLICT DO NOTHING.

## Sprint 004 - Isolamento de Tenant: Filtros de hospital_id [CONCLUIDA]
- ALTO-004: Filtro hospital_id no PurgeService: Adicionar hospital_id como parâmetro obrigatório em purge_table e purge_all_tables. O endpoint deve extrair hospital_id do usuário autenticado.
- ALTO-005: Filtro hospital_id no PATCH de dúvidas: Adicionar verificação de hospital_id no lookup inicial de dúvida no endpoint PATCH, espelhando o padrão já implementado no DELETE do mesmo arquivo.
- ALTO-006: Filtro hospital_id no soft-delete de indicadores: Adicionar .eq('hospital_id', hospital_id) no UPDATE de soft-delete de indicadores, consistente com o GET que já aplica o filtro.
- ALTO-003: Bloquear reassinalação cross-hospital de usuário ativo: Quando um usuário está ativo em outro hospital, o endpoint de re-convite deve retornar 409 ao invés de reatribuir o perfil.

## Sprint 005 - Middleware: CORS Origin Validation + IP Rate Limiter [CONCLUIDA]
- ALTO-001: Validar Origin antes de refletir em respostas CORS: No método _cors_error, verificar se a Origin recebida está em settings.cors_origins_list antes de incluir headers CORS na resposta.
- ALTO-002: Usar último IP confiável da cadeia X-Forwarded-For: Alterar _get_client_ip para usar o último IP da cadeia X-Forwarded-For (inserido pelo proxy de borda) ao invés do primeiro (controlável pelo atacante).
