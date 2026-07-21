import type {
  CampaignStatus,
  MandatoryCampaign,
  MandatoryCampaignActivate,
  MandatoryCampaignCreate,
  MandatoryCampaignDueDateUpdate,
  MandatoryCampaignListResponse,
  MandatoryCampaignResponse,
  MandatoryCampaignScopeReplace,
  MandatoryCampaignStatusResponse,
  MandatoryNextLessonResponse,
} from '@/types';
import { cacheInvalidatePrefix } from '@/lib/cache';
import { fetchApi } from './client';
import {
  adaptMandatoryCampaign,
  adaptMandatoryCampaignList,
  adaptMandatoryCampaignResponse,
  adaptMandatoryNextLesson,
} from './adapters';
import { buildQueryString } from './query';

export interface MandatoryCampaignListFilters {
  status?: CampaignStatus;
  trackId?: string;
  cursor?: string;
  limit?: number;
}

interface RawCampaignCreate {
  track_id: string;
}

interface RawCampaignScopeReplace {
  team_ids: string[];
  sector_ids: string[];
  doctor_overrides: Array<{ doctor_id: string; action: 'include' | 'exclude' }>;
}

interface RawCampaignDueDate {
  current_due_date: string;
}

interface RawCampaignStatusResponse {
  id: string;
  status: CampaignStatus;
  activated_at?: string | null;
  archived_at?: string | null;
  original_due_date?: string | null;
  current_due_date?: string | null;
  assignment_summary?: {
    current_count: number;
    completed_count: number;
    pending_count: number;
    exited_count: number;
  } | null;
}

function createIdempotencyKey(prefix: string): string {
  const randomId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${randomId}`;
}

function invalidateCampaignData(): void {
  cacheInvalidatePrefix('mandatory-campaigns:');
  cacheInvalidatePrefix('mandatory-next-lesson:');
  cacheInvalidatePrefix('manager-cockpit:');
  cacheInvalidatePrefix('doctor-home:');
}

function mapStatusResponse(raw: RawCampaignStatusResponse): MandatoryCampaignStatusResponse {
  return {
    id: raw.id,
    status: raw.status,
    activatedAt: raw.activated_at ?? null,
    archivedAt: raw.archived_at ?? null,
    originalDueDate: raw.original_due_date ?? null,
    currentDueDate: raw.current_due_date ?? null,
    assignmentSummary: raw.assignment_summary
      ? {
          currentCount: raw.assignment_summary.current_count,
          completedCount: raw.assignment_summary.completed_count,
          pendingCount: raw.assignment_summary.pending_count,
          exitedCount: raw.assignment_summary.exited_count,
        }
      : null,
  };
}

export const mandatoryCampaignsApi = {
  async list(filters: MandatoryCampaignListFilters = {}): Promise<MandatoryCampaignListResponse> {
    const response = await fetchApi<{
      items: Parameters<typeof adaptMandatoryCampaignList>[0]['items'];
      next_cursor?: string | null;
    }>(
      `/api/manager/mandatory-campaigns${buildQueryString({
        status: filters.status,
        track_id: filters.trackId,
        cursor: filters.cursor,
        limit: filters.limit,
      })}`
    );
    const adapted = adaptMandatoryCampaignList(response);
    if (!filters.status || filters.status !== 'archived') {
      adapted.items = adapted.items.filter((campaign) => campaign.status !== 'archived');
    }
    return adapted;
  },

  async get(campaignId: string): Promise<MandatoryCampaign> {
    const response = await fetchApi<Parameters<typeof adaptMandatoryCampaign>[0]>(
      `/api/manager/mandatory-campaigns/${campaignId}`
    );
    return adaptMandatoryCampaign(response);
  },

  async create(
    payload: MandatoryCampaignCreate,
    idempotencyKey = createIdempotencyKey('mandatory-campaign-create')
  ): Promise<MandatoryCampaign> {
    const response = await fetchApi<Parameters<typeof adaptMandatoryCampaign>[0]>(
      '/api/manager/mandatory-campaigns',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ track_id: payload.trackId } satisfies RawCampaignCreate),
      }
    );
    invalidateCampaignData();
    return adaptMandatoryCampaign(response);
  },

  async replaceScope(
    campaignId: string,
    payload: MandatoryCampaignScopeReplace,
    idempotencyKey = createIdempotencyKey('mandatory-campaign-scope')
  ): Promise<MandatoryCampaign> {
    const rawPayload: RawCampaignScopeReplace = {
      team_ids: payload.teamIds,
      sector_ids: payload.sectorIds,
      doctor_overrides: payload.doctorOverrides.map((override) => ({
        doctor_id: override.doctorId,
        action: override.action,
      })),
    };
    const response = await fetchApi<Parameters<typeof adaptMandatoryCampaign>[0]>(
      `/api/manager/mandatory-campaigns/${campaignId}/scope`,
      {
        method: 'PUT',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(rawPayload),
      }
    );
    invalidateCampaignData();
    return adaptMandatoryCampaign(response);
  },

  async activate(
    campaignId: string,
    payload: MandatoryCampaignActivate,
    idempotencyKey = createIdempotencyKey('mandatory-campaign-activate')
  ): Promise<MandatoryCampaign> {
    const response = await fetchApi<Parameters<typeof adaptMandatoryCampaign>[0]>(
      `/api/manager/mandatory-campaigns/${campaignId}/activate`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ current_due_date: payload.currentDueDate }),
      }
    );
    invalidateCampaignData();
    return adaptMandatoryCampaign(response);
  },

  async updateDueDate(
    campaignId: string,
    payload: MandatoryCampaignDueDateUpdate,
    idempotencyKey = createIdempotencyKey('mandatory-campaign-due-date')
  ): Promise<MandatoryCampaignResponse> {
    const response = await fetchApi<Parameters<typeof adaptMandatoryCampaignResponse>[0]>(
      `/api/manager/mandatory-campaigns/${campaignId}/due-date`,
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ current_due_date: payload.currentDueDate } satisfies RawCampaignDueDate),
      }
    );
    invalidateCampaignData();
    return adaptMandatoryCampaignResponse(response);
  },

  async archive(
    campaignId: string,
    idempotencyKey = createIdempotencyKey('mandatory-campaign-archive')
  ): Promise<MandatoryCampaignStatusResponse> {
    const response = await fetchApi<RawCampaignStatusResponse>(
      `/api/manager/mandatory-campaigns/${campaignId}/archive`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
      }
    );
    invalidateCampaignData();
    return mapStatusResponse(response);
  },

  async getMyNextLesson(options: RequestInit = {}): Promise<MandatoryNextLessonResponse> {
    const response = await fetchApi<Parameters<typeof adaptMandatoryNextLesson>[0]>(
      '/api/mandatory-campaigns/my-next-lesson',
      options
    );
    return adaptMandatoryNextLesson(response);
  },
};
