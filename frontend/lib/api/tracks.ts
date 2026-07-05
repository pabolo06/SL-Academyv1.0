import {
  Track,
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
import { fetchApi } from './client';
import { buildQueryString } from './query';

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
  getCompletedInTrack: (trackId: string) =>
    fetchApi<{ completed_lesson_ids: string[] }>(`/api/test-attempts/track/${trackId}/completed`),
};
