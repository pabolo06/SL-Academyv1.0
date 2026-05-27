-- ============================================================================
-- SL Academy - usuários de teste para ambiente local/dev
--
-- Execute com:
--   psql "$DATABASE_URL" -f backend/scripts/create_test_users.sql
--
-- Credenciais criadas/atualizadas:
--   gestor@teste.com / teste123  -> manager
--   medico@teste.com / teste123  -> doctor
--
-- Observação: este script insere diretamente em auth.users para facilitar dev.
-- Não use em produção.
-- ============================================================================

DO $$
DECLARE
    hospital_uuid UUID;
    medico_uuid UUID;
    gestor_uuid UUID;
BEGIN
    -- O schema atual de hospitals possui apenas id, name, created_at e deleted_at.
    SELECT id
      INTO hospital_uuid
      FROM public.hospitals
     WHERE deleted_at IS NULL
       AND name IN ('Hospital Teste', 'Hospital Santa Lucia')
     ORDER BY CASE WHEN name = 'Hospital Teste' THEN 0 ELSE 1 END
     LIMIT 1;

    IF hospital_uuid IS NULL THEN
        INSERT INTO public.hospitals (name)
        VALUES ('Hospital Teste')
        RETURNING id INTO hospital_uuid;

        RAISE NOTICE 'Hospital criado com ID: %', hospital_uuid;
    ELSE
        RAISE NOTICE 'Hospital reutilizado com ID: %', hospital_uuid;
    END IF;

    -- ------------------------------------------------------------------------
    -- Médico de teste
    -- ------------------------------------------------------------------------
    SELECT id INTO medico_uuid
      FROM auth.users
     WHERE email = 'medico@teste.com'
     LIMIT 1;

    IF medico_uuid IS NULL THEN
        INSERT INTO auth.users (
            instance_id,
            id,
            aud,
            role,
            email,
            encrypted_password,
            email_confirmed_at,
            recovery_sent_at,
            last_sign_in_at,
            raw_app_meta_data,
            raw_user_meta_data,
            created_at,
            updated_at,
            confirmation_token,
            email_change,
            email_change_token_new,
            recovery_token
        ) VALUES (
            '00000000-0000-0000-0000-000000000000',
            gen_random_uuid(),
            'authenticated',
            'authenticated',
            'medico@teste.com',
            crypt('teste123', gen_salt('bf')),
            now(),
            now(),
            now(),
            '{"provider":"email","providers":["email"]}'::jsonb,
            jsonb_build_object(
                'full_name', 'Médico Teste',
                'role', 'doctor',
                'hospital_id', hospital_uuid::text,
                'is_focal_point', false
            ),
            now(),
            now(),
            '',
            '',
            '',
            ''
        )
        RETURNING id INTO medico_uuid;
    ELSE
        UPDATE auth.users
           SET encrypted_password = crypt('teste123', gen_salt('bf')),
               email_confirmed_at = COALESCE(email_confirmed_at, now()),
               raw_app_meta_data = '{"provider":"email","providers":["email"]}'::jsonb,
               raw_user_meta_data = jsonb_build_object(
                   'full_name', 'Médico Teste',
                   'role', 'doctor',
                   'hospital_id', hospital_uuid::text,
                   'is_focal_point', false
               ),
               updated_at = now(),
               deleted_at = NULL
         WHERE id = medico_uuid;
    END IF;

    INSERT INTO auth.identities (
        provider_id,
        user_id,
        identity_data,
        provider,
        last_sign_in_at,
        created_at,
        updated_at
    ) VALUES (
        medico_uuid::text,
        medico_uuid,
        jsonb_build_object(
            'sub', medico_uuid::text,
            'email', 'medico@teste.com',
            'email_verified', true,
            'phone_verified', false
        ),
        'email',
        now(),
        now(),
        now()
    )
    ON CONFLICT (provider_id, provider) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           identity_data = EXCLUDED.identity_data,
           updated_at = now();

    INSERT INTO public.profiles (
        id,
        hospital_id,
        full_name,
        role,
        is_focal_point,
        consent_timestamp,
        created_at,
        deleted_at
    ) VALUES (
        medico_uuid,
        hospital_uuid,
        'Médico Teste',
        'doctor',
        false,
        now(),
        now(),
        NULL
    )
    ON CONFLICT (id) DO UPDATE
       SET hospital_id = EXCLUDED.hospital_id,
           full_name = EXCLUDED.full_name,
           role = EXCLUDED.role,
           is_focal_point = EXCLUDED.is_focal_point,
           consent_timestamp = COALESCE(public.profiles.consent_timestamp, EXCLUDED.consent_timestamp),
           deleted_at = NULL;

    RAISE NOTICE 'Usuário médico pronto: medico@teste.com (senha: teste123), ID: %', medico_uuid;

    -- ------------------------------------------------------------------------
    -- Gestor de teste
    -- ------------------------------------------------------------------------
    SELECT id INTO gestor_uuid
      FROM auth.users
     WHERE email = 'gestor@teste.com'
     LIMIT 1;

    IF gestor_uuid IS NULL THEN
        INSERT INTO auth.users (
            instance_id,
            id,
            aud,
            role,
            email,
            encrypted_password,
            email_confirmed_at,
            recovery_sent_at,
            last_sign_in_at,
            raw_app_meta_data,
            raw_user_meta_data,
            created_at,
            updated_at,
            confirmation_token,
            email_change,
            email_change_token_new,
            recovery_token
        ) VALUES (
            '00000000-0000-0000-0000-000000000000',
            gen_random_uuid(),
            'authenticated',
            'authenticated',
            'gestor@teste.com',
            crypt('teste123', gen_salt('bf')),
            now(),
            now(),
            now(),
            '{"provider":"email","providers":["email"]}'::jsonb,
            jsonb_build_object(
                'full_name', 'Gestor Teste',
                'role', 'manager',
                'hospital_id', hospital_uuid::text,
                'is_focal_point', false
            ),
            now(),
            now(),
            '',
            '',
            '',
            ''
        )
        RETURNING id INTO gestor_uuid;
    ELSE
        UPDATE auth.users
           SET encrypted_password = crypt('teste123', gen_salt('bf')),
               email_confirmed_at = COALESCE(email_confirmed_at, now()),
               raw_app_meta_data = '{"provider":"email","providers":["email"]}'::jsonb,
               raw_user_meta_data = jsonb_build_object(
                   'full_name', 'Gestor Teste',
                   'role', 'manager',
                   'hospital_id', hospital_uuid::text,
                   'is_focal_point', false
               ),
               updated_at = now(),
               deleted_at = NULL
         WHERE id = gestor_uuid;
    END IF;

    INSERT INTO auth.identities (
        provider_id,
        user_id,
        identity_data,
        provider,
        last_sign_in_at,
        created_at,
        updated_at
    ) VALUES (
        gestor_uuid::text,
        gestor_uuid,
        jsonb_build_object(
            'sub', gestor_uuid::text,
            'email', 'gestor@teste.com',
            'email_verified', true,
            'phone_verified', false
        ),
        'email',
        now(),
        now(),
        now()
    )
    ON CONFLICT (provider_id, provider) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           identity_data = EXCLUDED.identity_data,
           updated_at = now();

    INSERT INTO public.profiles (
        id,
        hospital_id,
        full_name,
        role,
        is_focal_point,
        consent_timestamp,
        created_at,
        deleted_at
    ) VALUES (
        gestor_uuid,
        hospital_uuid,
        'Gestor Teste',
        'manager',
        false,
        now(),
        now(),
        NULL
    )
    ON CONFLICT (id) DO UPDATE
       SET hospital_id = EXCLUDED.hospital_id,
           full_name = EXCLUDED.full_name,
           role = EXCLUDED.role,
           is_focal_point = EXCLUDED.is_focal_point,
           consent_timestamp = COALESCE(public.profiles.consent_timestamp, EXCLUDED.consent_timestamp),
           deleted_at = NULL;

    RAISE NOTICE 'Usuário gestor pronto: gestor@teste.com (senha: teste123), ID: %', gestor_uuid;
END $$;

SELECT
    u.id,
    u.email,
    p.role,
    h.name AS hospital_name,
    u.email_confirmed_at,
    p.consent_timestamp,
    u.created_at
FROM auth.users u
LEFT JOIN public.profiles p ON u.id = p.id
LEFT JOIN public.hospitals h ON p.hospital_id = h.id
WHERE u.email IN ('medico@teste.com', 'gestor@teste.com')
ORDER BY u.email;
