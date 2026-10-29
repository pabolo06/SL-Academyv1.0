import {
  LessonCompletion,
  LessonCompletionInput,
  Track,
  TrackAttachment,
  TrackModule,
  Lesson,
  LessonDetail,
  Question,
  QuestionAdmin,
  QuestionCreate,
  TestAttemptCreate,
  TestAttempt,
  TrackManagementIndicatorsFilters,
  TrackManagementIndicatorsResponse,
} from '@/types';
import { cacheInvalidatePrefix } from '@/lib/cache';
import { fetchApi } from './client';
import { adaptLessonCompletion } from './adapters';
import { buildQueryString } from './query';

function createIdempotencyKey(prefix: string): string {
  const randomId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${randomId}`;
}

export const trackApi = {
  getAll: (options: RequestInit = {}) => fetchApi<Track[]>('/api/tracks', options),
  getById: (id: string) => fetchApi<Track>(`/api/tracks/${id}`),
  getTrackIndicators: (
    filters: TrackManagementIndicatorsFilters = {},
    options: RequestInit = {}
  ) =>
    fetchApi<TrackManagementIndicatorsResponse>(
      `/api/manager/tracks/indicators${buildQueryString({
        track_id: filters.track_id,
        team_id: filters.team_id,
      })}`,
      options
    ),
  create: (data: Partial<Track>) =>
    fetchApi<Track>('/api/tracks', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: Partial<Track>) =>
    fetchApi<Track>(`/api/tracks/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) => fetchApi<void>(`/api/tracks/${id}`, { method: 'DELETE' }),
};

export const trackAttachmentApi = {
  getByTrack: (trackId: string) =>
    fetchApi<TrackAttachment[]>(`/api/tracks/${trackId}/attachments`),
  upload: (trackId: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return fetchApi<TrackAttachment>(`/api/tracks/${trackId}/attachments`, {
      method: 'POST',
      body: formData,
      timeoutMs: 60000,
    });
  },
  delete: (trackId: string, attachmentId: string) =>
    fetchApi<void>(`/api/tracks/${trackId}/attachments/${attachmentId}`, { method: 'DELETE' }),
  getDownloadUrl: (trackId: string, attachmentId: string) =>
    fetchApi<{ url: string }>(`/api/tracks/${trackId}/attachments/${attachmentId}/download`),
};

export const trackModuleApi = {
  getByTrack: (trackId: string, options: RequestInit = {}) =>
    fetchApi<TrackModule[]>(`/api/tracks/${trackId}/modules`, options),
  create: (trackId: string, data: Partial<TrackModule>) =>
    fetchApi<TrackModule>(`/api/tracks/${trackId}/modules`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (trackId: string, moduleId: string, data: Partial<TrackModule>) =>
    fetchApi<TrackModule>(`/api/tracks/${trackId}/modules/${moduleId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  delete: (trackId: string, moduleId: string) =>
    fetchApi<void>(`/api/tracks/${trackId}/modules/${moduleId}`, { method: 'DELETE' }),
};

export const lessonApi = {
  getAll: (options: RequestInit = {}) => fetchApi<Lesson[]>('/api/lessons', options),
  getByTrack: (trackId: string, options: RequestInit = {}) =>
    fetchApi<Lesson[]>(`/api/lessons/tracks/${trackId}/lessons`, options),
  getById: (id: string) => fetchApi<LessonDetail>(`/api/lessons/${id}`),
  create: (data: Partial<Lesson>) =>
    fetchApi<Lesson>('/api/lessons', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: Partial<Lesson>) =>
    fetchApi<Lesson>(`/api/lessons/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) => fetchApi<void>(`/api/lessons/${id}`, { method: 'DELETE' }),
  complete: async (
    lessonId: string,
    payload: LessonCompletionInput,
    idempotencyKey = createIdempotencyKey('lesson-completion')
  ): Promise<LessonCompletion> => {
    const response = await fetchApi<Parameters<typeof adaptLessonCompletion>[0]>(
      `/api/lessons/${lessonId}/completion`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          lesson_id: lessonId,
          completion_method: payload.completionMethod,
          ...(payload.testAttemptId ? { test_attempt_id: payload.testAttemptId } : {}),
          ...(payload.completedAt ? { completed_at: payload.completedAt } : {}),
        }),
      }
    );
    cacheInvalidatePrefix('mandatory-next-lesson:');
    cacheInvalidatePrefix('doctor-home:');
    return adaptLessonCompletion(response);
  },
};

export const questionApi = {
  getByLesson: (lessonId: string, type?: 'pre' | 'post') => {
    const params = type ? `?type=${type}` : '';
    return fetchApi<Question[]>(`/api/lessons/${lessonId}/questions${params}`);
  },
  getByLessonAdmin: (lessonId: string, type?: 'pre' | 'post') => {
    const params = type ? `?type=${type}` : '';
    return fetchApi<QuestionAdmin[]>(`/api/lessons/${lessonId}/questions/admin${params}`);
  },
  create: (data: QuestionCreate) =>
    fetchApi<QuestionAdmin>('/api/lessons/questions', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: Partial<Omit<QuestionCreate, 'lesson_id'>>) =>
    fetchApi<QuestionAdmin>(`/api/lessons/questions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    fetchApi<void>(`/api/lessons/questions/${id}`, { method: 'DELETE' }),
};

export const testAttemptApi = {
  submit: (data: TestAttemptCreate) =>
    fetchApi<TestAttempt>('/api/test-attempts', { method: 'POST', body: JSON.stringify(data) }),
  getByLesson: (lessonId: string, options: RequestInit = {}) =>
    fetchApi<TestAttempt[]>(`/api/test-attempts/lessons/${lessonId}/attempts`, options),
  getMine: (options: RequestInit = {}) =>
    fetchApi<TestAttempt[]>('/api/test-attempts/mine', options),
  getCompletedInTrack: (trackId: string) =>
    fetchApi<{ completed_lesson_ids: string[] }>(`/api/test-attempts/track/${trackId}/completed`),
};
