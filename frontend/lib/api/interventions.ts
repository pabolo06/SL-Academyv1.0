import type {
  EducationalIntervention,
  InterventionCreate,
  InterventionFilters,
  InterventionUpdate,
} from '@/types';
import { fetchApi } from './client';
import { adaptEducationalIntervention } from './adapters';
import { buildQueryString } from './query';

function toRawInterventionPayload(payload: InterventionCreate): Record<string, unknown> {
  return {
    team_id: payload.teamId,
    doctor_id: payload.doctorId,
    track_id: payload.trackId,
    doubt_id: payload.doubtId,
    origin_type: payload.originType,
    origin_factor: payload.originFactor,
    risk_factor_type: payload.riskFactorType,
    title: payload.title,
    description: payload.description,
    responsible_id: payload.responsibleId,
    due_date: payload.dueDate,
  };
}

function toRawInterventionUpdate(payload: InterventionUpdate): Record<string, unknown> {
  return {
    title: payload.title,
    description: payload.description,
    status: payload.status,
    responsible_id: payload.responsibleId,
    due_date: payload.dueDate,
    result_note: payload.resultNote,
  };
}

export const interventionsApi = {
  list: async (filters: InterventionFilters = {}): Promise<EducationalIntervention[]> => {
    const response = await fetchApi<Parameters<typeof adaptEducationalIntervention>[0][]>(
      `/api/manager/interventions${buildQueryString({
        team_id: filters.teamId,
        doctor_id: filters.doctorId,
        track_id: filters.trackId,
        doubt_id: filters.doubtId,
        status: filters.status,
        is_overdue: filters.isOverdue,
      })}`
    );
    return response.map(adaptEducationalIntervention);
  },

  create: async (payload: InterventionCreate, idempotencyKey: string): Promise<EducationalIntervention> => {
    const response = await fetchApi<Parameters<typeof adaptEducationalIntervention>[0]>(
      '/api/manager/interventions',
      {
        method: 'POST',
        body: JSON.stringify(toRawInterventionPayload(payload)),
        headers: { 'Idempotency-Key': idempotencyKey },
      }
    );
    return adaptEducationalIntervention(response);
  },

  update: async (
    interventionId: string,
    payload: InterventionUpdate,
    idempotencyKey: string
  ): Promise<EducationalIntervention> => {
    const response = await fetchApi<Parameters<typeof adaptEducationalIntervention>[0]>(
      `/api/manager/interventions/${interventionId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(toRawInterventionUpdate(payload)),
        headers: { 'Idempotency-Key': idempotencyKey },
      }
    );
    return adaptEducationalIntervention(response);
  },
};
