-- Escala de sobreaviso.
--
-- O hospital recebe do setor de pediatria (e, depois, de outras especialidades e
-- da enfermagem) uma escala de quem está de sobreaviso e o telefone de cada um.
-- Hoje isso vive fora da plataforma: o plantonista precisa achar um papel ou
-- perguntar a alguém para saber quem chamar.
--
-- Domínio isolado de propósito — não toca schedules/schedule_slots. Sobreaviso
-- não é plantão: não entra na escala do plantonista, não conta carga horária e
-- não é faturado. Modelar como schedule_slot forçaria o especialista a virar
-- usuário da plataforma e contaminaria o faturamento.

-- ============================================================================
-- ESPECIALIDADES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.on_call_specialties (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT on_call_specialties_name_not_blank CHECK (length(trim(name)) > 0)
);

-- Sem seed: quem define as especialidades é o gestor. Começa por pediatria e
-- cresce para ortopedia, enfermagem etc. sem mudança de schema.
CREATE UNIQUE INDEX IF NOT EXISTS on_call_specialties_hospital_name_unique
    ON public.on_call_specialties (hospital_id, lower(name))
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_on_call_specialties_hospital_position
    ON public.on_call_specialties (hospital_id, position)
    WHERE deleted_at IS NULL;

-- ============================================================================
-- CONTATOS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.on_call_contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    specialty_id UUID NOT NULL REFERENCES public.on_call_specialties(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    -- Guardado normalizado em E.164 (+5511999999999) para montar tel: e wa.me
    -- sem heurística na tela.
    phone TEXT NOT NULL,
    crm TEXT,
    notes TEXT,
    -- O especialista normalmente NÃO é usuário da plataforma: é um contato
    -- externo. Quando por acaso já for, este campo aponta para o perfil e o
    -- vínculo sobrevive à exclusão do usuário virando NULL.
    profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT on_call_contacts_name_not_blank CHECK (length(trim(full_name)) > 0),
    CONSTRAINT on_call_contacts_phone_e164 CHECK (phone ~ '^\+[1-9][0-9]{7,14}$')
);

CREATE INDEX IF NOT EXISTS idx_on_call_contacts_specialty
    ON public.on_call_contacts (specialty_id, full_name)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_on_call_contacts_hospital
    ON public.on_call_contacts (hospital_id)
    WHERE deleted_at IS NULL;

-- ============================================================================
-- ESCALA
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.on_call_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    specialty_id UUID NOT NULL REFERENCES public.on_call_specialties(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES public.on_call_contacts(id) ON DELETE CASCADE,
    -- Período livre em vez de dia ou turno: cobre o sobreaviso de 24h (07h→07h),
    -- o fim de semana inteiro como bloco e o meio período, que é exatamente como
    -- as escalas chegam do hospital.
    starts_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ends_at TIMESTAMP WITH TIME ZONE NOT NULL,
    notes TEXT,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT on_call_assignments_period_valid CHECK (ends_at > starts_at)
);

-- Sobreposição é permitida de propósito: dois especialistas cobrindo a mesma
-- janela é rotina (titular e apoio). A tela do gestor sinaliza, o banco não veta.
CREATE INDEX IF NOT EXISTS idx_on_call_assignments_lookup
    ON public.on_call_assignments (hospital_id, specialty_id, starts_at, ends_at)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_on_call_assignments_contact
    ON public.on_call_assignments (contact_id)
    WHERE deleted_at IS NULL;

-- ============================================================================
-- TRIGGERS
-- ============================================================================

DROP TRIGGER IF EXISTS on_call_specialties_updated_at ON public.on_call_specialties;
CREATE TRIGGER on_call_specialties_updated_at
    BEFORE UPDATE ON public.on_call_specialties
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS on_call_contacts_updated_at ON public.on_call_contacts;
CREATE TRIGGER on_call_contacts_updated_at
    BEFORE UPDATE ON public.on_call_contacts
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS on_call_assignments_updated_at ON public.on_call_assignments;
CREATE TRIGGER on_call_assignments_updated_at
    BEFORE UPDATE ON public.on_call_assignments
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Integridade cross-table que CHECK não alcança: contato e escala precisam ficar
-- dentro do mesmo hospital da especialidade, e a escala precisa apontar para um
-- contato daquela mesma especialidade. Sem isto, um bug de rota poderia publicar
-- o telefone de um hospital na tela de outro.
CREATE OR REPLACE FUNCTION public.validate_on_call_contact_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_specialty_hospital UUID;
BEGIN
    SELECT s.hospital_id
    INTO v_specialty_hospital
    FROM public.on_call_specialties s
    WHERE s.id = NEW.specialty_id
      AND s.deleted_at IS NULL;

    IF v_specialty_hospital IS NULL THEN
        RAISE EXCEPTION 'on_call_specialty_not_found' USING ERRCODE = 'P0002';
    END IF;

    IF v_specialty_hospital <> NEW.hospital_id THEN
        RAISE EXCEPTION 'on_call_tenant_mismatch' USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_on_call_contact_tenant_trigger ON public.on_call_contacts;
CREATE TRIGGER validate_on_call_contact_tenant_trigger
    BEFORE INSERT OR UPDATE OF specialty_id, hospital_id
    ON public.on_call_contacts
    FOR EACH ROW EXECUTE FUNCTION public.validate_on_call_contact_tenant();

CREATE OR REPLACE FUNCTION public.validate_on_call_assignment_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_contact_hospital UUID;
    v_contact_specialty UUID;
BEGIN
    SELECT c.hospital_id, c.specialty_id
    INTO v_contact_hospital, v_contact_specialty
    FROM public.on_call_contacts c
    WHERE c.id = NEW.contact_id
      AND c.deleted_at IS NULL;

    IF v_contact_hospital IS NULL THEN
        RAISE EXCEPTION 'on_call_contact_not_found' USING ERRCODE = 'P0002';
    END IF;

    IF v_contact_hospital <> NEW.hospital_id THEN
        RAISE EXCEPTION 'on_call_tenant_mismatch' USING ERRCODE = 'P0001';
    END IF;

    IF v_contact_specialty <> NEW.specialty_id THEN
        RAISE EXCEPTION 'on_call_specialty_mismatch' USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_on_call_assignment_tenant_trigger ON public.on_call_assignments;
CREATE TRIGGER validate_on_call_assignment_tenant_trigger
    BEFORE INSERT OR UPDATE OF contact_id, specialty_id, hospital_id
    ON public.on_call_assignments
    FOR EACH ROW EXECUTE FUNCTION public.validate_on_call_assignment_tenant();

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================
--
-- Leitura liberada para todo usuário do hospital: o plantonista precisa do
-- telefone às 3h da manhã, e é esse o ponto da feature. Escrita só do gestor.
-- Não existe caminho público — telefone e CRM de terceiros não vão para rota
-- anônima em hipótese nenhuma.

ALTER TABLE public.on_call_specialties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.on_call_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.on_call_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS on_call_specialties_select ON public.on_call_specialties;
DROP POLICY IF EXISTS on_call_specialties_write ON public.on_call_specialties;
DROP POLICY IF EXISTS on_call_contacts_select ON public.on_call_contacts;
DROP POLICY IF EXISTS on_call_contacts_write ON public.on_call_contacts;
DROP POLICY IF EXISTS on_call_assignments_select ON public.on_call_assignments;
DROP POLICY IF EXISTS on_call_assignments_write ON public.on_call_assignments;

CREATE POLICY on_call_specialties_select
    ON public.on_call_specialties FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

CREATE POLICY on_call_specialties_write
    ON public.on_call_specialties FOR ALL
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY on_call_contacts_select
    ON public.on_call_contacts FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

CREATE POLICY on_call_contacts_write
    ON public.on_call_contacts FOR ALL
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY on_call_assignments_select
    ON public.on_call_assignments FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

CREATE POLICY on_call_assignments_write
    ON public.on_call_assignments FOR ALL
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

REVOKE EXECUTE ON FUNCTION public.validate_on_call_contact_tenant()
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.validate_on_call_assignment_tenant()
    FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- COMENTÁRIOS
-- ============================================================================

COMMENT ON TABLE public.on_call_specialties IS
    'Especialidades de apoio com sobreaviso (pediatria, ortopedia, e futuramente
     enfermagem). Sem seed — o gestor cadastra.';
COMMENT ON TABLE public.on_call_contacts IS
    'Contatos de sobreaviso. Normalmente externos, sem login; profile_id só é
     preenchido quando a pessoa também é usuária do tenant.';
COMMENT ON COLUMN public.on_call_contacts.phone IS
    'Telefone em E.164 (+5511999999999), para montar tel: e wa.me direto.';
COMMENT ON TABLE public.on_call_assignments IS
    'Quem cobre qual especialidade em qual período. Sobreposição é permitida:
     titular e apoio na mesma janela é rotina.';
