import { Indicator, OccupationalAlert, MicroLearningTask, WatcherAlert } from '@/types';
import { fetchApi } from './client';

export const indicatorApi = {
  getAll: (
    category?: string,
    startDate?: string,
    endDate?: string,
    options: RequestInit = {}
  ) => {
    const params = new URLSearchParams();
    if (category) params.append('category', category);
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    const queryStr = params.toString() ? `?${params.toString()}` : '';
    return fetchApi<Indicator[]>(`/api/indicators${queryStr}`, options);
  },
  import: (data: any) =>
    fetchApi<any>('/api/indicators/import', { method: 'POST', body: JSON.stringify(data) }),
};

export const occupationalApi = {
  getAlerts: (acknowledged = false, options: RequestInit = {}) =>
    fetchApi<{ alerts: OccupationalAlert[]; count: number }>(
      `/api/occupational/alerts?acknowledged=${acknowledged}`,
      options
    ),
  acknowledgeAlert: (alertId: string) =>
    fetchApi<{ status: string; alert_id: string }>(
      `/api/occupational/alerts/${alertId}/acknowledge`,
      { method: 'PATCH' }
    ),
  runBurnoutScan: () =>
    fetchApi<{ status: string; doctors_scanned: number; alerts_created: number }>(
      '/api/occupational/scan/burnout',
      { method: 'POST' }
    ),
  getMicroLearning: (taskStatus = 'pending') =>
    fetchApi<{ tasks: MicroLearningTask[]; count: number }>(
      `/api/occupational/micro-learning?task_status=${taskStatus}`
    ),
  runMicroLearningScan: () =>
    fetchApi<{ status: string; doctors_checked: number; tasks_created: number }>(
      '/api/occupational/scan/micro-learning',
      { method: 'POST' }
    ),
};

export const watcherApi = {
  getAlerts: (params?: { unreadOnly?: boolean; severity?: string }) => {
    const q = new URLSearchParams();
    if (params?.unreadOnly) q.append('unread_only', 'true');
    if (params?.severity) q.append('severity', params.severity);
    return fetchApi<WatcherAlert[]>(`/api/watcher/alerts${q.toString() ? '?' + q.toString() : ''}`);
  },
  markRead: (alertId: string) =>
    fetchApi<{ alert_id: string; is_read: boolean }>(
      `/api/watcher/alerts/${alertId}/read`,
      { method: 'PATCH' }
    ),
  deleteAlert: (alertId: string) =>
    fetchApi<void>(`/api/watcher/alerts/${alertId}`, { method: 'DELETE' }),
  triggerCheck: (data: { track_id: string; search_term: string; sources?: string[] }) =>
    fetchApi<{ alerts_created: number; alerts: any[]; errors: any[] }>(
      '/api/watcher/check',
      { method: 'POST', body: JSON.stringify(data) }
    ),
};

export const feedbackApi = {
  submit: (lessonId: string, rating: number, comment?: string) =>
    fetchApi<{ id: string; rating: number }>(`/api/lessons/${lessonId}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ rating, comment: comment ?? null }),
    }),
};
