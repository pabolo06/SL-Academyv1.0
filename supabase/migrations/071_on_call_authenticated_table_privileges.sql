-- RLS policies in migrations 059 and 065 need table privileges to be reachable.
-- Grant only the table operations those policies authorize; RLS still scopes rows.

GRANT SELECT ON TABLE public.hospitals, public.hospital_shifts TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.on_call_specialties,
    public.on_call_contacts,
    public.on_call_assignments
TO authenticated;
