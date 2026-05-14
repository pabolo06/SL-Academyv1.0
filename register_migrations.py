import psycopg2

DB_URL = "postgresql://postgres:JnLEvr1ZS6xIUcrl@db.njlosuxvdgfegvraoorj.supabase.co:5432/postgres"

VERSIONS = [
    "001_init_schema",
    "002_add_consent_timestamp",
    "002_rls_policies_fixed",
    "003_triggers",
    "004_audit_logs",
    "005_performance_indexes",
    "006_test_helper_functions",
    "007_indicators_unique_constraint",
    "008_rename_hospital",
    "009_schedules",
    "010_hospital_features",
    "011_cdss_functions",
    "012_shift_swaps",
    "013_clinical_alerts",
    "014_hospital_integrations",
    "015_occupational_health",
    "016_add_missing_fk_indexes",
    "017_fix_storage_rls",
    "018_relax_video_bucket_mimetype",
    "019_lesson_feedbacks",
    "020_refactor_shift_swap_states",
    "021_shift_swap_approve_rpc",
    "022_schedule_slots_update_rls",
    "023_auto_approve_elite_rpc",
    "024_fix_rls_all_tables",
    "031_immutable_audit_logs",
    "032_session_revocations",
    "033_idempotency_logs",
]

conn = psycopg2.connect(DB_URL)
conn.autocommit = True
cur = conn.cursor()

for v in VERSIONS:
    cur.execute(
        "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES (%s, %s) ON CONFLICT DO NOTHING",
        (v, v),
    )
    print(f"  registered: {v}")

print(f"\nDone — {len(VERSIONS)} migrations registered.")
cur.close()
conn.close()
