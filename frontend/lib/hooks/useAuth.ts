'use client';

import { useCallback } from 'react';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import { refreshSession as refreshSessionRequest } from '@/lib/auth';
import { ApiError } from '@/lib/api/client';

export function useAuth() {
  return useAuthContext();
}

export function useSession() {
  const { user, initializing, sessionUnavailable, error } = useAuthContext();
  return { user, initializing, sessionUnavailable, error, isAuthenticated: user !== null };
}

export function useRefreshSession() {
  const { refresh, markSessionUnavailable, loading, error } = useAuthContext();
  const execute = useCallback(async () => {
    try {
      await refreshSessionRequest();
      return refresh();
    } catch (cause: unknown) {
      if (cause instanceof ApiError && cause.status === 503) {
        markSessionUnavailable?.();
      }
      throw cause;
    }
  }, [markSessionUnavailable, refresh]);
  return { refresh: execute, loading, error };
}

export function useLogout() {
  const { logout, loading, error } = useAuthContext();
  return { logout, loading, error };
}
