# SPEC_PROGRESS - segurança oslo

## Status: 12/12 sprints concluidas
Ultima atualizacao: 2026-05-26T01:27:25.250Z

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

## Sprint 006 - Async: I/O Bloqueante no Event Loop + Bug do Decorator with_retry [CONCLUIDA]
- ALTO-008: Mover revocation check para execução assíncrona: A chamada session_manager.get_session(request) em middleware/auth.py:dispatch() foi movida para asyncio.get_running_loop().run_in_executor(None, session_manager.get_session, request), removendo I/O síncrono do event loop e preservando a API sync do SessionManager (usada por outros callers síncronos como require_role).
- ALTO-009: Corrigir bug posicional no decorator with_retry: A assinatura de retry_with_backoff foi corrigida para async def retry_with_backoff(func, *args, max_retries=3, initial_delay=0.5, backoff_factor=2.0, **kwargs) — *args antes dos parâmetros nomeados os torna keyword-only, eliminando o TypeError ao chamar funções decoradas com argumentos posicionais. O wrapper também foi corrigido para retry_with_backoff(func, *args, max_retries=max_retries, **kwargs).
- BUGFIX: _decode_jwt_local em middleware/auth.py: Corrigido handler except para capturar Exception em vez de jose_jwt.exceptions.InvalidTokenError, alinhando o código ao contrato "Never propagates exceptions" documentado no docstring e corrigindo TypeError quando jose_jwt é mockado em testes.

## Sprint 006 - Async: I/O Bloqueante no Event Loop + Bug do Decorator with_retry [CONCLUIDA]
- ALTO-008: Mover revocation check para execução assíncrona: A chamada session_manager.get_session(request) no middleware é síncrona e bloqueia o event loop. Migrar para execução async ou via run_in_executor.
- ALTO-009: Corrigir bug posicional no decorator with_retry: O decorator chama retry_with_backoff(func, max_retries=max_retries, *args, **kwargs) causando TypeError quando a função decorada recebe args posicionais. Corrigir a assinatura para usar keyword-only.

## Sprint 007 - AI Security: Proteção contra Prompt Injection [CONCLUIDA]
- ALTO-010: Isolar doubt_text com delimitadores no prompt de sumarização: O campo doubt_text é concatenado diretamente no prompt sem delimitadores. Envolver em tags estruturais e adicionar instrução explícita de que é dado do usuário.
- ALTO-011: Remover context do system prompt e validar tamanho: O campo context do AssistantRequest é concatenado diretamente no system prompt. Mover para mensagem de usuário separada e adicionar max_length no modelo Pydantic.

## Sprint 008 - Redis: Rate Limiter Compartilhado + Init Lock + SCAN [CONCLUIDA]
- MEDIO-001: Rate limiter com backend Redis compartilhado: Migrar o estado do rate limiter de memória in-process para Redis, usando operações atômicas INCR + EXPIRE. O limite deve ser respeitado globalmente entre todos os workers.
- MEDIO-005: Lock na inicialização lazy do cliente Redis: Proteger a inicialização do cliente Redis com asyncio.Lock para evitar múltiplos ConnectionPool órfãos quando várias coroutines chamam _get_redis() simultaneamente.
- MEDIO-006: Substituir Redis KEYS por SCAN em invalidate_cache: O comando KEYS é O(N) e bloqueia o Redis. Substituir por SCAN iterativo com batches para operação não-bloqueante.

## Sprint 009 - Hardening: Tenant CDSS + Role Validation + Error Messages + CSP [CONCLUIDA]
- MEDIO-002: Verificar ownership no endpoint de embedding CDSS: Antes de despachar a task de embedding, verificar que a lição pertence ao hospital do gestor autenticado.
- MEDIO-007: Validar ChatMessage.role como Literal: O campo role em ChatMessage é str sem restrição, permitindo envio de role:'system'. Mudar para Literal['user', 'assistant'].
- MEDIO-008: Remover mensagens de exceção internas das respostas HTTP: Substituir str(e) em detail de HTTPException por mensagem genérica, logando o erro completo no servidor.
- MEDIO-009: Adicionar Content-Security-Policy ao middleware: O SecurityHeadersMiddleware omite CSP. Adicionar header Content-Security-Policy com política restritiva para API.

## Sprint 010 - Auth: Migração passlib → bcrypt direto [CONCLUIDA]
- MEDIO-010: Substituir passlib por bcrypt nativo: Remover passlib de requirements.txt e migrar todo código que usa CryptContext para a API nativa do bcrypt (hashpw/checkpw). Garantir compatibilidade com hashes existentes.

## Sprint 011 - Low Priority: Celery Retry + YouTube Validation + CORS Nativo + Session Cookie [CONCLUIDA]
- BAIXO-005: Diferenciar erros transientes de permanentes no Celery: Tasks de AI agora retentam apenas exceções transientes conhecidas (httpx Timeout/Connect e Groq APIConnection/RateLimit), logando e propagando erros permanentes sem retry.
- BAIXO-006: Validação de formato e rate limiting no endpoint YouTube: videoId validado com regex ^[a-zA-Z0-9_-]{11}$ antes de chamadas externas e endpoint público protegido por rate limiting por IP.
- BAIXO-007: Remover fastapi-cors e usar CORSMiddleware nativo: Configuração CORS usa fastapi.middleware.cors.CORSMiddleware com settings.cors_origins_list, sem dependência fastapi-cors.
- BAIXO-001: Remover access_token Supabase do cookie de sessão: Token de acesso é armazenado em Redis com TTL curto, resolvido server-side e com fallback para cookies legados.

## Sprint 011 - Low Priority: Celery Retry + YouTube Validation + CORS Nativo + Session Cookie [CONCLUIDA]
- BAIXO-005: Diferenciar erros transientes de permanentes no Celery: Tasks Celery retentam indiscriminadamente. Definir lista de exceções transientes e só retentar essas — erros permanentes devem propagar imediatamente.
- BAIXO-006: Validação de formato e rate limiting no endpoint YouTube: O endpoint público /api/youtube/duration aceita videoId sem validação. Adicionar regex ^[a-zA-Z0-9_-]{11}$ e rate limiting por IP.
- BAIXO-007: Remover fastapi-cors e usar CORSMiddleware nativo: Substituir o pacote não oficial fastapi-cors==0.0.6 pelo CORSMiddleware nativo do FastAPI, mantendo a mesma configuração de origens.
- BAIXO-001: Remover access_token Supabase do cookie de sessão: O JWT de acesso Supabase está serializado no cookie Fernet. Mover para Redis com TTL curto para reduzir raio de dano de vazamento de SESSION_SECRET_KEY.

## Sprint 012 - CI/CD: Atualização de Dependências e Monitoramento [CONCLUIDA]
- MEDIO-003 + BAIXO-002 + BAIXO-004: Atualizar pip e setuptools no CI/CD: Adicionar pip install --upgrade pip setuptools ao pipeline de CI/CD e Dockerfile para consolidar versões vendorizadas de pyparsing, distro e pkg_resources.
- BAIXO-003: Documentar monitoramento de CVEs para playwright + rebrowser_playwright: Criar documentação sobre a necessidade de atualizar playwright e rebrowser_playwright em conjunto (ambos vindos de scrapling).
