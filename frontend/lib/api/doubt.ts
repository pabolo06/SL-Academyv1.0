import type {
  Doubt,
  DoubtCreate,
  DoubtCriticalityUpdate,
  ManagerialDoubtFilters,
  ManagerialDoubtsResponse,
} from '@/types';
import { fetchApi } from './client';
import { buildQueryString } from './query';

export const doubtApi = {
  getAll: (status?: string, lessonId?: string) => {
    const params = new URLSearchParams();
    if (status) params.append('status', status);
    if (lessonId) params.append('lesson_id', lessonId);
    const queryStr = params.toString() ? `?${params.toString()}` : '';
    return fetchApi<Doubt[]>(`/api/doubts${queryStr}`);
  },
  create: (data: DoubtCreate) =>
    fetchApi<Doubt>('/api/doubts', { method: 'POST', body: JSON.stringify(data) }),
  answer: (id: string, answer: string) =>
    fetchApi<Doubt>(`/api/doubts/${id}`, { method: 'PATCH', body: JSON.stringify({ answer }) }),
  delete: (id: string) =>
    fetchApi<undefined>(`/api/doubts/${id}`, { method: 'DELETE' }),
  getManager: (filters: ManagerialDoubtFilters = {}) =>
    fetchApi<ManagerialDoubtsResponse>(
      `/api/doubts/manager${buildQueryString({
        status: filters.status,
        track_id: filters.track_id,
        lesson_id: filters.lesson_id,
        team_id: filters.team_id,
        criticality: filters.criticality,
        operational_status: filters.operational_status,
        theme: filters.theme,
        search: filters.search,
      })}`
    ),
  reviewCriticality: (
    id: string,
    payload: DoubtCriticalityUpdate,
    idempotencyKey: string
  ) =>
    fetchApi<Doubt>(`/api/doubts/${id}/criticality`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
};
