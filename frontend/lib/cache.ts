/**
 * Simple in-memory SWR-style cache for API responses.
 * Keeps the last fetched value and a timestamp.
 * On cache hit within TTL, returns stale data immediately.
 * Caller decides whether to also fire a background revalidation.
 */

const _store = new Map<string, { data: unknown; ts: number }>();

export function cacheGet<T>(key: string, ttlMs: number): T | null {
  const entry = _store.get(key);
  if (entry && Date.now() - entry.ts < ttlMs) return entry.data as T;
  return null;
}

export function cacheSet(key: string, data: unknown): void {
  _store.set(key, { data, ts: Date.now() });
}

export function cacheInvalidate(key: string): void {
  _store.delete(key);
}

export function cacheInvalidatePrefix(prefix: string): void {
  for (const key of _store.keys()) {
    if (key.startsWith(prefix)) _store.delete(key);
  }
}

/** Remove every in-memory response cache during logout or user switching. */
export function cacheClear(): void {
  _store.clear();
}

/** TTL presets (ms) */
export const TTL = {
  DOCTORS:       5 * 60_000, // 5 min  — list rarely changes
  TRACKS:        2 * 60_000, // 2 min
  SCHEDULE:         30_000,  // 30 s   — stale-while-revalidate
  INDICATORS:    2 * 60_000, // 2 min
  ALERTS:           15_000,  // 15 s   — near real-time
  COCKPIT:          60_000,  // 60 s max — managerial cockpit (SPEC requirement)
  DOUBTS_SLA:       60_000,  // 60 s max — pending/SLA doubts (SPEC requirement)
  INTERVENTIONS:    60_000,  // 60 s max — open interventions (SPEC requirement)
  PA_RESULTS:       60_000,  // 60 s — PA context, entries and analysis
} as const;
