/**
 * SL Academy Platform - API Client
 * Centralized API calls with error handling.
 * Frontend acts as a "dumb client" — 100% of data traffic routes through FastAPI.
 */

import { Track, Lesson, LessonDetail, Question, TestAttemptCreate, TestAttempt, Doubt, DoubtCreate, Indicator, RecommendationRequest, RecommendationResponse, AssistantRequest, AssistantResponse, Schedule, ScheduleSlotCreate, ScheduleSlot, OccupationalAlert, MicroLearningTask, WatcherAlert, ShiftSwapRequest, RosteringChatMessage, RosteringChatResponse, CdssResponse, User, CreateUserRequest } from '@/types';
import { API_URL } from './config';
import { supabase, isSupabaseConfigured } from './supabase';

class ApiError extends Error {
  constructor(public status: number, message: string, public details?: any) {
    super(message);
    this.name = 'ApiError';
  }
}

async function fetchApi<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${API_URL}${endpoint}`;
  try {
    const authHeaders = await getAuthHeaders();
    const finalHeaders = {
      'Content-Type': 'application/json',
      ...authHeaders,
      ...options.headers,
    };

    const response = await fetch(url, {
      ...options,
      credentials: 'include',
      headers: finalHeaders,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Unknown error' }));
      throw new ApiError(
        response.status,
        error.error?.message || error.message || 'Request failed'
      );
    }

    if (response.status === 204 || response.headers.get('content-length') === '0') {
      return undefined as T;
    }
    return response.json();
  } catch (error: any) {
    if (error instanceof ApiError) throw error;
    const message = error.message || 'Request failed';
    if (process.env.NODE_ENV !== 'production') {
      console.error(`API Error at ${url}:`, message);
    }
    throw new ApiError(500, message);
  }
}

// Auth headers use supabase.auth only (initial login flow) — no supabase.from() calls
async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    if (isSupabaseConfigured()) {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        return { 'Authorization': `Bearer ${session.access_token}` };
      }
    }
  } catch (e) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('Falha ao obter headers de autenticação:', e);
    }
  }
  return {};
}

// Track API
export const trackApi = {
  getAll: () => fetchApi<Track[]>('/api/tracks'),
  getById: (id: string) => fetchApi<Track>(`/api/tracks/${id}`),
  create: (data: Partial<Track>) =>
    fetchApi<Track>('/api/tracks', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: Partial<Track>) =>
    fetchApi<Track>(`/api/tracks/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) => fetchApi<void>(`/api/tracks/${id}`, { method: 'DELETE' }),
};

// Lesson API
export const lessonApi = {
  getAll: () => fetchApi<Lesson[]>('/api/lessons'),
  getByTrack: (trackId: string) => fetchApi<Lesson[]>(`/api/lessons/tracks/${trackId}/lessons`),
  getById: (id: string) => fetchApi<LessonDetail>(`/api/lessons/${id}`),
  create: (data: Partial<Lesson>) =>
    fetchApi<Lesson>('/api/lessons', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: Partial<Lesson>) =>
    fetchApi<Lesson>(`/api/lessons/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) => fetchApi<void>(`/api/lessons/${id}`, { method: 'DELETE' }),
};

// Question API
export const questionApi = {
  getByLesson: (lessonId: string, type?: 'pre' | 'post') => {
    const params = type ? `?type=${type}` : '';
    return fetchApi<Question[]>(`/api/lessons/${lessonId}/questions${params}`);
  },
};

// Test Attempt API
export const testAttemptApi = {
  submit: (data: TestAttemptCreate) =>
    fetchApi<TestAttempt>('/api/test-attempts', { method: 'POST', body: JSON.stringify(data) }),
  getByLesson: (lessonId: string) =>
    fetchApi<TestAttempt[]>(`/api/test-attempts/lessons/${lessonId}/attempts`),
};

// Doubt API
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
};

// Schedule API
export const scheduleApi = {
  getDoctors: () => fetchApi<{ id: string; full_name: string }[]>('/api/schedule/doctors'),
  getSchedule: (weekStart: string) =>
    fetchApi<Schedule>(`/api/schedule?week_start=${weekStart}`),
  addSlot: (scheduleId: string, slot: ScheduleSlotCreate) =>
    fetchApi<ScheduleSlot>(`/api/schedule/${scheduleId}/slots`, {
      method: 'POST',
      body: JSON.stringify(slot),
    }),
  removeSlot: (slotId: string) =>
    fetchApi<void>(`/api/schedule/slots/${slotId}`, { method: 'DELETE' }),
  publishSchedule: (scheduleId: string) =>
    fetchApi<Schedule>(`/api/schedule/${scheduleId}/publish`, { method: 'PATCH' }),
  getMyShifts: () => fetchApi<ScheduleSlot[]>('/api/schedule/my-shifts'),
};

// Indicator API
export const indicatorApi = {
  getAll: (category?: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (category) params.append('category', category);
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    const queryStr = params.toString() ? `?${params.toString()}` : '';
    return fetchApi<Indicator[]>(`/api/indicators${queryStr}`);
  },
  import: (data: any) =>
    fetchApi<any>('/api/indicators/import', { method: 'POST', body: JSON.stringify(data) }),
};

// AI API
export const aiApi = {
  getRecommendations: (data: RecommendationRequest) =>
    fetchApi<RecommendationResponse>('/api/generate-recommendations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  sendMessage: (data: AssistantRequest) =>
    fetchApi<AssistantResponse>('/api/assistant', { method: 'POST', body: JSON.stringify(data) }),
};

// Upload API — uses raw fetch to allow multipart/form-data (no Content-Type override)
export const uploadApi = {
  image: async (file: File): Promise<{ url: string; filename: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    const authHeaders = await getAuthHeaders();

    const response = await fetch(`${API_URL}/api/upload/image`, {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders,
      body: formData,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Upload failed' }));
      throw new ApiError(response.status, error.error?.message || 'Upload failed');
    }

    return response.json();
  },

  spreadsheet: async (file: File): Promise<any> => {
    const formData = new FormData();
    formData.append('file', file);
    const authHeaders = await getAuthHeaders();

    const response = await fetch(`${API_URL}/api/upload/spreadsheet`, {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders,
      body: formData,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Upload failed' }));
      throw new ApiError(response.status, error.error?.message || 'Upload failed');
    }

    return response.json();
  },
};

// Occupational Health API
export const occupationalApi = {
  getAlerts: (acknowledged = false) =>
    fetchApi<{ alerts: OccupationalAlert[]; count: number }>(
      `/api/occupational/alerts?acknowledged=${acknowledged}`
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

// Watcher API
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

// Rostering API
export const rosteringApi = {
  chat: (messages: RosteringChatMessage[]) =>
    fetchApi<RosteringChatResponse>('/api/rostering/chat', {
      method: 'POST',
      body: JSON.stringify({ messages }),
    }),
  getSwaps: (status?: string) => {
    const q = status ? `?status=${status}` : '';
    return fetchApi<ShiftSwapRequest[]>(`/api/rostering/swaps${q}`);
  },
  approveSwap: (swapId: string) =>
    fetchApi<{ swap_id: string; status: string }>(
      `/api/rostering/swaps/${swapId}/approve`,
      { method: 'PATCH' }
    ),
  rejectSwap: (swapId: string) =>
    fetchApi<{ swap_id: string; status: string }>(
      `/api/rostering/swaps/${swapId}/reject`,
      { method: 'PATCH' }
    ),
};

// CDSS API
export const cdssApi = {
  ask: (question: string, chatHistory: RosteringChatMessage[] = []) =>
    fetchApi<CdssResponse>('/api/cdss/ask', {
      method: 'POST',
      body: JSON.stringify({ question, top_k: 5, chat_history: chatHistory }),
    }),
  embedAll: () =>
    fetchApi<{ embedded: number; errors: number }>('/api/cdss/embed-all', { method: 'POST' }),
};

// User Management API
export const userApi = {
  getAll: () => fetchApi<User[]>('/api/admin/users'),
  invite: (data: CreateUserRequest) =>
    fetchApi<{ status: string; user_id: string; email: string }>(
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

export { ApiError };
