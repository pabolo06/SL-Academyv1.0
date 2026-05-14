import { User, CreateUserRequest } from '@/types';
import { fetchApi } from './client';

export const userApi = {
  getAll: () => fetchApi<User[]>('/api/admin/users'),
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
