import { User, CreateUserRequest } from '@/types';
import { fetchApi } from './client';
import { buildQueryString } from './query';

export const userApi = {
  getAll: (filters: { team_id?: string | null } = {}) =>
    fetchApi<User[]>(`/api/admin/users${buildQueryString({ team_id: filters.team_id })}`),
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
};
