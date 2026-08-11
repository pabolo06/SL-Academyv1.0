import {
  AdminUser,
  CreateUserRequest,
  ResendInviteResponse,
  ResendInviteStatusResponse,
  ResendInviteStatusViewModel,
  ResendInviteViewModel,
  User,
} from '@/types';
import { fetchApi } from './client';
import { adaptResendInviteResponse, adaptResendInviteStatusResponse } from './adapters';
import { buildQueryString } from './query';

const RESEND_INVITE_TIMEOUT_MS = 20_000;

function createResendInviteIdempotencyKey(): string {
  const randomId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `resend-invite-${randomId}`;
}

export const userApi = {
  getAll: (filters: { team_id?: string | null } = {}) =>
    fetchApi<AdminUser[]>(`/api/admin/users${buildQueryString({ team_id: filters.team_id })}`),
  invite: (data: CreateUserRequest) =>
    fetchApi<{ status: string; user_id: string; email: string; invite_link?: string }>(
      '/api/admin/users/invite',
      { method: 'POST', body: JSON.stringify(data) }
    ),
  update: (id: string, data: Partial<Pick<User, 'full_name' | 'role' | 'is_focal_point'>>) =>
    fetchApi<{ status: string }>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  delete: (id: string) => fetchApi<void>(`/api/admin/users/${id}`, { method: 'DELETE' }),
  resendInvite: async (
    userId: string,
    idempotencyKey = createResendInviteIdempotencyKey(),
  ): Promise<ResendInviteViewModel> => {
    const response = await fetchApi<ResendInviteResponse>(
      `/api/admin/users/${userId}/resend-invite`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({}),
        timeoutMs: RESEND_INVITE_TIMEOUT_MS,
      },
    );
    return adaptResendInviteResponse(response);
  },
  getResendInviteStatus: async (
    userId: string,
    idempotencyKey: string,
  ): Promise<ResendInviteStatusViewModel> => {
    const response = await fetchApi<ResendInviteStatusResponse>(
      `/api/admin/users/${userId}/resend-invite/status`,
      {
        method: 'GET',
        headers: { 'Idempotency-Key': idempotencyKey },
        skipIdempotencyKey: true,
      },
    );
    return adaptResendInviteStatusResponse(response);
  },
};
