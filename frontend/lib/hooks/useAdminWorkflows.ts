'use client';

import { useCallback, useState } from 'react';
import type { User } from '@/types';
import { ApiError, fetchApi } from '@/lib/api/client';

export interface PurgeResponse {
  dry_run: boolean;
  total_purged: number;
  purged_by_table: Record<string, number>;
}

export type PurgeEndpoint = 'purge' | 'purge-deleted';

export interface DeleteAccountResponse {
  success: boolean;
  message: string;
}

export type UserUpdatePayload = Partial<Pick<User, 'full_name' | 'role' | 'is_focal_point'>>;

export function useDeleteAccount() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const execute = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      return await fetchApi<DeleteAccountResponse>('/api/auth/me', {
        method: 'DELETE',
        expectedStatus: 200,
      });
    } catch (cause: unknown) {
      setError(cause);
      throw cause;
    } finally {
      setIsLoading(false);
    }
  }, []);

  return { execute, isLoading, error, reset: () => setError(null) };
}

export function useUpdateUser() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const execute = useCallback(async (userId: string, changes: UserUpdatePayload) => {
    setIsLoading(true);
    setError(null);
    try {
      if (Object.keys(changes).length === 0 || Object.values(changes).some((value) => value === null)) {
        throw new ApiError(422, 'User update requires changed non-null fields');
      }
      return await fetchApi<{ status: 'updated'; user_id: string }>(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(changes),
        expectedStatus: 200,
      });
    } catch (cause: unknown) {
      setError(cause);
      throw cause;
    } finally {
      setIsLoading(false);
    }
  }, []);

  return { execute, isLoading, error, reset: () => setError(null) };
}

export function usePurgeDeletedRecords() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [lastResponse, setLastResponse] = useState<PurgeResponse | null>(null);

  const request = useCallback(async (confirm: boolean, endpoint: PurgeEndpoint) => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetchApi<PurgeResponse>(`/api/admin/${endpoint}?dry_run=${!confirm}`, {
        method: 'POST',
        body: JSON.stringify({ confirm }),
      });
      setLastResponse(response);
      return response;
    } catch (cause: unknown) {
      setError(cause);
      throw cause;
    } finally {
      setIsLoading(false);
    }
  }, []);

  return {
    preview: (endpoint: PurgeEndpoint = 'purge') => request(false, endpoint),
    execute: (endpoint: PurgeEndpoint = 'purge') => request(true, endpoint),
    isLoading,
    error,
    lastResponse,
    reset: () => {
      setError(null);
      setLastResponse(null);
    },
  };
}

export function isSessionInvalidError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}
