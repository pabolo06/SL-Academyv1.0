-- Documentos de apoio (PDF) anexados às trilhas clínicas.
--
-- O gestor anexa e remove; o médico apenas visualiza. O arquivo vive no bucket
-- privado 'track-documents' e todo o I/O de storage passa pelo backend com o
-- service client (mesmo fluxo do bucket 'images'): o download do médico é feito
-- por signed URL de curta duração, então o bucket não precisa de policies para
-- o role authenticated.

CREATE TABLE IF NOT EXISTS public.track_attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    track_id UUID NOT NULL REFERENCES public.tracks(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    file_size_bytes BIGINT NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'application/pdf',
    uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT track_attachments_file_name_not_blank CHECK (length(trim(file_name)) > 0),
    CONSTRAINT track_attachments_file_size_positive CHECK (file_size_bytes > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS track_attachments_storage_path_unique
    ON public.track_attachments (storage_path);

CREATE INDEX IF NOT EXISTS track_attachments_track_active_idx
    ON public.track_attachments (track_id, created_at)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS track_attachments_hospital_idx
    ON public.track_attachments (hospital_id);

CREATE INDEX IF NOT EXISTS track_attachments_uploaded_by_idx
    ON public.track_attachments (uploaded_by);

COMMENT ON TABLE public.track_attachments IS
    'PDFs de apoio anexados pelo gestor a uma trilha; médicos do hospital só leem.';

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================

ALTER TABLE public.track_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "track_attachments_select" ON public.track_attachments;
DROP POLICY IF EXISTS "track_attachments_insert" ON public.track_attachments;
DROP POLICY IF EXISTS "track_attachments_update" ON public.track_attachments;

-- Qualquer usuário do hospital (médico ou gestor) enxerga os anexos.
CREATE POLICY "track_attachments_select"
    ON public.track_attachments FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

-- Apenas gestores anexam.
CREATE POLICY "track_attachments_insert"
    ON public.track_attachments FOR INSERT
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

-- Apenas gestores removem (soft delete via deleted_at).
CREATE POLICY "track_attachments_update"
    ON public.track_attachments FOR UPDATE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

-- ============================================================================
-- STORAGE BUCKET
-- ============================================================================

-- Bucket privado: leitura somente por signed URL emitida pelo backend.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'track-documents',
    'track-documents',
    false,
    20971520, -- 20 MB
    ARRAY['application/pdf']
)
ON CONFLICT (id) DO UPDATE
    SET public = false,
        file_size_limit = 20971520,
        allowed_mime_types = ARRAY['application/pdf'];
