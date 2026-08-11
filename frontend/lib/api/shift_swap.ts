import { fetchApi } from './client';
import {
  BatchSwapConstraintsResultApi,
  BatchSwapConstraintsResult,
  ShiftSwapRequestApi,
  ShiftSwapRequest,
  SwapCandidate,
  SwapCandidateApi,
  SwapCandidatesResponse,
  SwapCandidatesResponseApi,
  SwapConstraintsResultApi,
  SwapConstraintsResult,
} from '@/types';

function normalizeSwapCandidate(candidate: SwapCandidateApi): SwapCandidate {
  return {
    doctorId: candidate.doctor_id,
    doctorName: candidate.doctor_name,
    role: candidate.role ?? '',
    eligible: candidate.eligible,
    isAvailable: candidate.is_available,
    blockedReason: candidate.blocked_reason ?? undefined,
  };
}

function normalizeSwapCandidatesResponse(
  response: SwapCandidatesResponseApi | SwapCandidateApi[],
  slotId: string
): SwapCandidatesResponse {
  if (Array.isArray(response)) {
    return {
      slotId,
      teamId: '',
      teamName: '',
      sectorName: '',
      candidates: response.map(normalizeSwapCandidate),
    };
  }

  return {
    slotId: response.slot_id,
    teamId: response.team_id,
    teamName: response.team_name,
    sectorName: response.sector_name,
    candidates: response.candidates.map(normalizeSwapCandidate),
  };
}

function normalizeSwapConstraints(result: SwapConstraintsResultApi): SwapConstraintsResult {
  return {
    isValid: result.is_valid,
    warnings: result.warnings,
  };
}

function normalizeBatchSwapConstraints(
  results: BatchSwapConstraintsResultApi
): BatchSwapConstraintsResult {
  return Object.fromEntries(
    Object.entries(results).map(([requestId, result]) => [
      requestId,
      normalizeSwapConstraints(result),
    ])
  );
}

export function normalizeShiftSwapRequest(request: ShiftSwapRequestApi): ShiftSwapRequest {
  return {
    id: request.id,
    hospitalId: request.hospital_id,
    requesterId: request.requester_id,
    targetId: request.target_id,
    slotId: request.slot_id,
    reason: request.reason ?? undefined,
    status: request.status,
    decidedBy: request.decided_by ?? request.reviewed_by ?? undefined,
    decidedAt: request.decided_at ?? request.reviewed_at ?? undefined,
    autoApprovedReason: request.auto_approved_reason ?? undefined,
    createdAt: request.created_at,
    updatedAt: request.updated_at ?? undefined,
    requesterName: request.requester_name ?? undefined,
    targetName: request.target_name ?? undefined,
    slotDate: request.slot_date ?? undefined,
    slotShift: request.slot_shift ?? undefined,
    shiftType: request.shift_type ?? request.slot_shift ?? undefined,
    teamId: request.team_id ?? undefined,
    teamName: request.team_name ?? undefined,
    sectorId: request.sector_id ?? undefined,
    sectorName: request.sector_name ?? undefined,
    isUnclassified: request.is_unclassified ?? request.team_id == null,
    newDoctorId: request.new_doctor_id ?? undefined,
  };
}

export const shiftSwapApi = {
  // Doctor: create a swap request
  createRequest: async (data: { slotId: string; targetId: string; reason?: string }) => {
    const request = await fetchApi<ShiftSwapRequestApi>('/api/shift-swap/request', {
      method: 'POST',
      body: JSON.stringify({
        slot_id: data.slotId,
        target_id: data.targetId,
        reason: data.reason,
      }),
    });
    return normalizeShiftSwapRequest(request);
  },

  // Doctor: my submitted requests
  getMyRequests: async () => {
    const requests = await fetchApi<ShiftSwapRequestApi[]>('/api/shift-swap/my-requests');
    return requests.map(normalizeShiftSwapRequest);
  },

  // Doctor: requests targeting me
  getIncoming: async () => {
    const requests = await fetchApi<ShiftSwapRequestApi[]>('/api/shift-swap/incoming');
    return requests.map(normalizeShiftSwapRequest);
  },

  // Manager: all pending
  getPending: async () => {
    const requests = await fetchApi<ShiftSwapRequestApi[]>('/api/shift-swap/pending');
    return requests.map(normalizeShiftSwapRequest);
  },

  // Available doctors for a slot
  getAvailableDoctors: async (slotId: string, options?: { includeBlocked?: boolean }) => {
    const params = new URLSearchParams();
    if (options?.includeBlocked) {
      params.set('include_blocked', 'true');
    }
    const query = params.toString();
    const response = await fetchApi<SwapCandidatesResponseApi | SwapCandidateApi[]>(
      `/api/shift-swap/available-doctors/${slotId}${query ? `?${query}` : ''}`
    );
    return normalizeSwapCandidatesResponse(response, slotId);
  },

  // Manager: approve — Idempotency-Key prevents double-approval on retry
  approve: async (requestId: string, decisionReason?: string) => {
    const request = await fetchApi<ShiftSwapRequestApi>(`/api/shift-swap/approve/${requestId}`, {
      method: 'POST',
      body: decisionReason ? JSON.stringify({ decision_reason: decisionReason }) : undefined,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    return normalizeShiftSwapRequest(request);
  },

  // Manager: reject with reason — Idempotency-Key prevents double-rejection on retry
  reject: async (requestId: string, decisionReason: string) => {
    const request = await fetchApi<ShiftSwapRequestApi>(`/api/shift-swap/reject/${requestId}`, {
      method: 'POST',
      body: JSON.stringify({ decision_reason: decisionReason }),
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    return normalizeShiftSwapRequest(request);
  },

  // Doctor: cancel own pending request — Idempotency-Key prevents duplicate cancellation on retry
  cancel: async (requestId: string, reason?: string) => {
    const request = await fetchApi<ShiftSwapRequestApi>(`/api/shift-swap/cancel/${requestId}`, {
      method: 'POST',
      body: reason ? JSON.stringify({ reason }) : undefined,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    return normalizeShiftSwapRequest(request);
  },

  // Doctor: withdraw pending request (legacy-compatible alias)
  withdraw: (requestId: string) =>
    fetchApi<undefined>(`/api/shift-swap/request/${requestId}`, { method: 'DELETE' }),

  // Doctor: permanently delete a completed request from history
  deleteHistory: (requestId: string) =>
    fetchApi<undefined>(`/api/shift-swap/history/${requestId}`, { method: 'DELETE' }),

  // Manager: S5.3 — Hard Rules evaluation for a specific request
  getConstraints: async (requestId: string) => {
    const result = await fetchApi<SwapConstraintsResultApi>(
      `/api/shift-swap/${requestId}/constraints`
    );
    return normalizeSwapConstraints(result);
  },

  // Manager: M-06 — batch Hard Rules evaluation (eliminates N+1 in PendingSwapsTable)
  batchConstraints: async (requestIds: string[]) => {
    const results = await fetchApi<BatchSwapConstraintsResultApi>(
      '/api/shift-swap/batch-constraints',
      {
        method: 'POST',
        body: JSON.stringify(requestIds),
      }
    );
    return normalizeBatchSwapConstraints(results);
  },
};
