-- Assinatura de calendário externo (.ics) para os plantões do médico.
--
-- Clientes de calendário (Google Agenda, Outlook, Apple) buscam a URL de forma
-- não autenticada e não enviam cookie de sessão, então o segredo vive na própria
-- URL. Isso torna o token uma credencial portadora: quem tiver o link lê a escala
-- daquele médico. Daí as decisões abaixo.
--
--   * guardamos apenas o SHA-256 do token — um vazamento do banco não devolve
--     links utilizáveis;
--   * o token é revogável e rotacionável (revoked_at), com no máximo um ativo
--     por médico;
--   * last_used_at permite ao médico perceber uso inesperado.

CREATE TABLE IF NOT EXISTS public.calendar_feed_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    -- SHA-256 hex do token; o valor em claro só existe na resposta da criação.
    token_hash TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    last_used_at TIMESTAMP WITH TIME ZONE,
    revoked_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT calendar_feed_tokens_hash_format CHECK (token_hash ~ '^[a-f0-9]{64}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS calendar_feed_tokens_hash_unique
    ON public.calendar_feed_tokens (token_hash);

-- No máximo um token ativo por médico: emitir de novo rotaciona o anterior.
CREATE UNIQUE INDEX IF NOT EXISTS calendar_feed_tokens_active_per_doctor
    ON public.calendar_feed_tokens (doctor_id)
    WHERE revoked_at IS NULL;

COMMENT ON TABLE public.calendar_feed_tokens IS
    'Tokens de assinatura .ics. O token em claro nunca é persistido — só o SHA-256.
     A rota do feed é pública por necessidade dos clientes de calendário, então o
     token é a única credencial: mantenha-o revogável e nunca o registre em log.';
COMMENT ON COLUMN public.calendar_feed_tokens.last_used_at IS
    'Última leitura do feed, para o médico detectar uso indevido do link.';

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================

ALTER TABLE public.calendar_feed_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "calendar_feed_tokens_select" ON public.calendar_feed_tokens;
DROP POLICY IF EXISTS "calendar_feed_tokens_insert" ON public.calendar_feed_tokens;
DROP POLICY IF EXISTS "calendar_feed_tokens_update" ON public.calendar_feed_tokens;

-- O médico só enxerga e administra o próprio token. Gestores não têm acesso:
-- o link dá acesso de leitura à agenda pessoal e não é dado operacional da escala.
-- A rota pública do feed roda com service role e resolve o hash fora da RLS.
CREATE POLICY "calendar_feed_tokens_select"
    ON public.calendar_feed_tokens FOR SELECT
    USING (
        doctor_id = (SELECT auth.uid())
        AND hospital_id = (SELECT public.user_hospital_id())
    );

CREATE POLICY "calendar_feed_tokens_insert"
    ON public.calendar_feed_tokens FOR INSERT
    WITH CHECK (
        doctor_id = (SELECT auth.uid())
        AND hospital_id = (SELECT public.user_hospital_id())
    );

CREATE POLICY "calendar_feed_tokens_update"
    ON public.calendar_feed_tokens FOR UPDATE
    USING (
        doctor_id = (SELECT auth.uid())
        AND hospital_id = (SELECT public.user_hospital_id())
    )
    WITH CHECK (
        doctor_id = (SELECT auth.uid())
        AND hospital_id = (SELECT public.user_hospital_id())
    );
