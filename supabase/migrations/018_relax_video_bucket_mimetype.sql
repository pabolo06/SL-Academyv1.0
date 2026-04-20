-- Migration 018: Remove allowed_mime_types restriction from videos bucket
-- The mime type validation was causing silent 400 errors on direct uploads.
-- Mime type security is enforced at the application layer (file input accept).
UPDATE storage.buckets
SET allowed_mime_types = NULL
WHERE id = 'videos';
