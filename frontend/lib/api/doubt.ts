import { Doubt, DoubtCreate } from '@/types';
import { fetchApi } from './client';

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
};
