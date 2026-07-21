# Sugestões de enriquecimento da SPEC de segurança

SPEC alvo: `C:\Users\pablo\OneDrive\Documentos\Oslo\.lionclaw\Security\SPECsecurity-20260715_121936.md`

## ALTO-001 - Revogação fail-closed

- **E1** [APLICADO] [ALTO-001] A migração de `session_revocations` não define como converter as linhas legadas, que não têm `session_id` nem `expires_at`, apesar de o rollout exigir `session_id NOT NULL`; não é possível inferir o identificador de sessão dessas linhas.
  Opções: a) adicionar colunas nullable, manter a consulta legada por `user_id` por quatro horas, excluir/arquivar linhas legadas expiradas e só então aplicar `NOT NULL`; b) manter `session_id` nullable permanentemente e tratar `NULL` como revogação por usuário; c) criar uma nova tabela por sessão e preservar a atual para revogações por usuário.
  Sugestão: opção a - preserva a janela de segurança dos cookies antigos e termina com o schema estrito descrito na SPEC.

- **E2** [APLICADO] [ALTO-001] O contrato mistura `401` ou `403` para perfil removido, `deleted_at`, role divergente e tenant divergente, e não define quais rotas são consideradas “operações privilegiadas” nem como um erro de banco é distinguido de sessão inválida no retorno atual `Optional[dict]`.
  Opções: a) revalidar em todo `require_role`, usar `401` para perfil ausente/excluído, `403` para role/tenant divergente e propagar uma exceção tipada para `503`; b) usar `401` para toda divergência; c) revalidar todas as rotas protegidas, não só `require_role`.
  Sugestão: opção a - mantém o escopo declarado, torna os status determinísticos e permite testar fail-closed sem confundir indisponibilidade com credencial inválida.

- **E3** [APLICADO] [ALTO-001] O TTL e a renovação de `session_token:{session_id}` não estão definidos; hoje o token dura uma hora, enquanto o cookie dura quatro horas e pode ter expiração deslizante, o que pode quebrar consultas RLS após o token sumir.
  Opções: a) TTL igual ao tempo restante de `expires_at`, renovado junto do cookie e nunca além da validade real do access token; b) TTL fixo de quatro horas, sem renovação; c) manter uma hora e exigir nova autenticação quando o token expirar.
  Sugestão: opção a - alinha cookie, Redis e expiração do token sem prolongar credenciais além do permitido.

## MEDIO-001 - Rate limiting de login

- **E4** [APLICADO] [MEDIO-001] A chave do rate limit está ambígua: a SPEC alterna entre “identificador atual” (IP) e hash opcional do email, sem dizer se os limites são combinados ou substitutos.
  Opções: a) aplicar dois buckets independentes, IP normalizado e HMAC do email normalizado, bloqueando se qualquer um exceder cinco tentativas; b) manter somente IP; c) usar uma chave composta IP+email.
  Sugestão: opção a - limita brute force distribuído por conta e ataques de muitas contas por um mesmo IP, sem armazenar email em claro.

- **E5** [APLICADO] [MEDIO-001] O fallback local não define comportamento ao atingir `fallback_max_keys`, limpeza, concorrência nem o efeito de múltiplos workers/réplicas, nos quais cada processo permitiria sua própria cota.
  Opções: a) remover expirados, recusar novas chaves com `503` quando ainda cheio, proteger operações com lock e documentar que a cota é por processo; b) expulsar a chave menos recente e continuar; c) falhar `503` sempre que Redis cair, sem fallback local.
  Sugestão: opção a - mantém o fallback pedido sem permitir bypass por pressão de cardinalidade; teste deve cobrir corrida e limite cheio.

## MEDIO-002 - Logout server-side

- **E6** [APLICADO] [MEDIO-002] Há contradição entre validar revogação antes da rota e exigir logout idempotente: a segunda chamada com o mesmo cookie seria barrada pelo middleware com `401`, não retornaria sucesso idempotente.
  Opções: a) tornar `/api/auth/logout` um caso autenticado especial que valida integridade/expiração do cookie, aceita revogação já existente e retorna `200`; b) considerar `401` na repetição como idempotência aceitável e ajustar o critério; c) retornar `204` para cookie ausente ou já revogado.
  Sugestão: opção a - preserva o contrato `LogoutResponse` e torna o critério de repetição verificável.

- **E7** [APLICADO] [MEDIO-002] O critério exige remover o token Redis, mas a seção de fluxo permite sucesso quando essa remoção falha; falta definir status, métrica e garantia pós-condição.
  Opções: a) retornar `200` se a revogação no banco foi persistida, expirar o cookie e registrar métrica/alerta de falha Redis; b) retornar `503` também na falha Redis; c) tentar a remoção de Redis de forma assíncrona após responder.
  Sugestão: opção a - o banco já bloqueia o cookie copiado e evita declarar falha de logout após a revogação autoritativa ter ocorrido.

## MEDIO-003 - JWT estrito

- **E8** [APLICADO] [MEDIO-003] A SPEC não declara explicitamente se o fallback remoto para Supabase deve ser removido quando a decodificação local estrita falhar; mantê-lo pode aceitar um token que o novo contrato local rejeitou.
  Opções: a) nunca fazer fallback remoto após falha local e falhar startup/configuração se o segredo/issuer obrigatório estiver ausente; b) permitir fallback remoto somente quando o segredo não estiver configurado; c) manter o fallback para qualquer falha.
  Sugestão: opção a - garante que existe uma única política de validação, como exigido pelo critério.

- **E9** [APLICADO] [MEDIO-003] “`iat` e `sub` válidos” não define tolerância de relógio, tipo/formato de `iat` e formato de `sub`.
  Opções: a) exigir timestamps numéricos, `iat` não futuro com leeway de 30 segundos, `exp` futuro com o mesmo leeway e `sub` UUID válido; b) usar leeway de 60 segundos; c) apenas exigir presença, deixando a biblioteca validar o que validar por padrão.
  Sugestão: opção a - produz testes determinísticos e evita que “claim presente” seja confundido com “claim válido”.

## ALTO-003 - I/O da rota de IA

- **E10** [APLICADO] [ALTO-003] Não há comportamento definido para falha após a publicação Celery, especialmente se o registro Redis falhar: a API pode devolver `503` embora a task já esteja executando, e a tentativa manual pode duplicá-la.
  Opções: a) gerar `task_id` antes, registrar estado idempotente, publicar com esse ID e tornar retry do mesmo pedido deduplicável por chave de idempotência; b) aceitar o estado incerto, retornar `503` e confiar apenas na idempotência interna da task; c) publicar primeiro e retornar `202` mesmo se o registro de status falhar.
  Sugestão: opção a - elimina o resultado “falhou para o cliente, mas executou no servidor” e torna o retry seguro.

- **E11** [APLICADO] [ALTO-003] Os timeouts individuais têm defaults no bloco de ambiente, mas não há orçamento total da rota nem SLO mensurável para o teste de concorrência.
  Opções: a) manter Supabase 5 s, Redis 2 s e broker 5 s, impor orçamento total de 8 s e testar que 10 enfileiramentos com dependência lenta não fazem `/health` ultrapassar 500 ms; b) orçamento total de 12 s e health até 1 s; c) deixar limiares definidos apenas no teste pelo implementador.
  Sugestão: opção a - transforma o critério de concorrência em aceite objetivo sem depender da máquina do desenvolvedor para medir crescimento quadrático.

## ALTO-004 - Multipart seguro

- **E12** [APLICADO] [ALTO-004] A rastreabilidade cita `CVE-2026-53539` como falha de query string do `python-multipart`, mas esse identificador não corresponde ao pacote; a correção `0.0.31` está ligada a `CVE-2026-53540` (Content-Length negativo). Além disso, `0.0.32` já existe, enquanto a SPEC mistura faixa `>=0.0.31` com “versão exata resolvida”.
  Opções: a) corrigir para `CVE-2026-53540` e fixar `python-multipart==0.0.32`; b) corrigir o CVE e fixar `==0.0.31`; c) manter `>=0.0.31` e validar a versão resolvida apenas no build.
  Sugestão: opção a - corrige a referência verificável e mantém pin exato no padrão atual do `requirements.txt`.

- **E13** [APLICADO] [ALTO-004] A arquitetura de limites estruturais não é implementável apenas no `error_handler.py`: FastAPI/Starlette parseia `UploadFile` antes de entrar na função da rota, e limite de corpo não limita sozinho partes, headers, preâmbulo e epílogo.
  Opções: a) combinar middleware ASGI que limita bytes recebidos por path com parser multipart configurado/substituído para `max_files=1`, `max_fields=3`, headers e estrutura; b) remover `UploadFile=File(...)` e fazer parsing streaming explícito nas duas rotas; c) confiar apenas nos limites internos da versão atualizada.
  Sugestão: opção a - preserva os contratos FastAPI existentes e aplica cada limite na camada que realmente o conhece.

- **E14** [APLICADO] [ALTO-004] “5/10 MB mais overhead” não fornece limite total exato, e não há limite explícito para o boundary, apesar de ser entrada controlada pelo cliente.
  Opções: a) permitir 64 KiB de overhead (`5 MiB + 64 KiB` e `10 MiB + 64 KiB`) e boundary de até 256 bytes; b) permitir 1 MiB de overhead e boundary de 256 bytes; c) rejeitar qualquer corpo total acima de 5/10 MiB, incluindo framing.
  Sugestão: opção a - acomoda headers e delimitadores normais sem deixar o teto indefinido.

- **E15** [APLICADO] [ALTO-004] A planilha limita arquivo e linhas, mas não colunas, tamanho de célula, expansão de XLSX compactado, tempo de parsing ou tamanho da resposta; um arquivo de 10 MB ainda pode consumir memória/CPU excessivas.
  Opções: a) adicionar limites configuráveis de 200 colunas, 64 KiB por célula, 50 MiB descompactados, parsing em threadpool com timeout de 10 s e resposta máxima; b) aceitar apenas CSV neste escopo; c) manter apenas 10 MB/10.000 linhas e registrar esse risco como fora de escopo.
  Sugestão: opção a - fecha os caminhos de exaustão que permanecem depois de endurecer somente o framing multipart.

- **E16** [REJEITADO] [ALTO-004] Os dois uploads dizem apenas “Auth: Sim”; não está explícito se doctor e manager podem usar ambos, nem se a URL assinada de imagem deve preservar a validade atual de um ano.
  Opções: a) preservar acesso para `doctor|manager` no próprio `hospital_id` e URL por um ano; b) restringir planilha a manager e manter imagem para ambos; c) definir outra matriz por endpoint e reduzir a validade da URL.
  Sugestão: opção a - preserva o comportamento atual e torna a permissão testável sem introduzir regra de produto nova.

## Frontend e contratos transversais

- **E17** [APLICADO] [FRONTEND] O tratamento global de `401` não define como escolher entre `/login` e `/login-gestor`, e os formatos de erro variam entre `{"detail":...}` e `{"error":{"message":...}}`; também falta dizer se a contagem de `Retry-After` sobrevive a reload/nova aba.
  Opções: a) normalizar ambos os envelopes no client, redirecionar paths `/manager/*` para `/login-gestor` e demais para `/login`, persistindo o bloqueio de `429` até timestamp em `sessionStorage`; b) sempre redirecionar para `/login`; c) cada página trata os status sem regra global.
  Sugestão: opção a - preserva os dois domínios de login e evita bypass visual do cooldown por rerender/reload.

- **E18** [APLICADO] [OBSERVABILIDADE] A SPEC lista métricas e “alertar quando houver uso contínuo”, mas não define o coletor, limiares, janela, destino nem deduplicação; o coletor atual é apenas em memória por processo.
  Opções: a) usar `core.monitoring.metrics` para contadores e Sentry/`core.alerts` para alertas, definindo janelas e cooldowns por evento; b) emitir somente logs estruturados e configurar alertas externamente no Railway; c) adicionar Prometheus/serviço externo neste escopo.
  Sugestão: opção a - reutiliza infraestrutura existente, desde que a SPEC fixe limiares concretos antes da implementação.

- **E19** [APLICADO] [SEGURANÇA TRANSVERSAL] Em produção o cookie usa `SameSite=None`, mas a SPEC não determina proteção de origem/CSRF para os POSTs impactados (`logout`, upload e enfileiramento de IA); CORS sozinho não impede envio cross-site.
  Opções: a) exigir `Origin` ou `Referer` da allowlist em todos os POSTs impactados autenticados por cookie, antes de qualquer efeito; b) declarar CSRF fora de escopo e registrar risco residual; c) introduzir token CSRF explícito no frontend e backend.
  Sugestão: opção a - reutiliza o padrão já aplicado em outras mutações do projeto e evita ampliar o escopo com um novo mecanismo de token.
