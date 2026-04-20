-- Migration 017: Create videos bucket and enforce RLS on storage.objects
-- Upload is now done directly from the frontend using the user's JWT.
-- Security is enforced entirely via RLS — no backend presigned URL needed.

-- Create the bucket if it doesn't exist (idempotent)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'videos',
    'videos',
    true,
    734003200, -- 700 MB in bytes
    ARRAY['video/mp4', 'video/webm', 'video/ogg']
)
ON CONFLICT (id) DO UPDATE
    SET public = true,
        file_size_limit = 734003200,
        allowed_mime_types = ARRAY['video/mp4', 'video/webm', 'video/ogg'];

-- Drop any pre-existing policies on storage.objects for the videos bucket
DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects'
          AND policyname LIKE '%videos%'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
    END LOOP;
END $$;

-- SELECT: any authenticated user can read videos
CREATE POLICY "videos_select_authenticated"
ON storage.objects FOR SELECT
TO authenticated
USING (bucket_id = 'videos');

-- INSERT: only managers can upload
CREATE POLICY "videos_insert_managers_only"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'videos'
    AND EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND role = 'manager'
          AND deleted_at IS NULL
    )
);

-- UPDATE: only managers can overwrite
CREATE POLICY "videos_update_managers_only"
ON storage.objects FOR UPDATE
TO authenticated
USING (
    bucket_id = 'videos'
    AND EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND role = 'manager'
          AND deleted_at IS NULL
    )
);

-- DELETE: only managers can delete
CREATE POLICY "videos_delete_managers_only"
ON storage.objects FOR DELETE
TO authenticated
USING (
    bucket_id = 'videos'
    AND EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND role = 'manager'
          AND deleted_at IS NULL
    )
);
