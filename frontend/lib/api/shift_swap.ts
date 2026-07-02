import { fetchApi } from './client';
import {
  BatchSwapConstraintsResultApi,
  BatchSwapConstraintsResult,
  Doctor,
  DoctorApi,
  ShiftSwapRequestApi,
  ShiftSwapRequest,
  SwapConstraintsResultApi,
  SwapConstraintsResult,
} from '@/types';

function normalizeDoctor(doctor: DoctorApi): Doctor {
  return {
    id: doctor.id,
    fullName: doctor.full_name,
    email: doctor.email,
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
    reviewedBy: request.reviewed_by ?? undefined,
    reviewedAt: request.reviewed_at ?? undefined,
    autoApprovedReason: request.auto_approved_reason ?? undefined,
    createdAt: request.created_at,
    requesterName: request.requester_name ?? undefined,
    targetName: request.target_name ?? undefined,
    slotDate: request.slot_date ?? undefined,
    slotShift: request.slot_shift ?? undefined,
  };
}

export const shiftSwapApi = {
  // Doctor: create a swap request
  createRequest: async (data: { slot_id: string; target_id: string; reason?: string }) => {
    const request = await fetchApi<ShiftSwapRequestApi>('/api/shift-swap/request', {
      method: 'POST',
      body: JSON.stringify(data),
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
  getAvailableDoctors: async (slotId: string) => {
    const doctors = await fetchApi<DoctorApi[]>(`/api/shift-swap/available-doctors/${slotId}`);
    return doctors.map(normalizeDoctor);
  },

  // Manager: approve — Idempotency-Key prevents double-approval on retry
  approve: async (requestId: string) => {
    const request = await fetchApi<ShiftSwapRequestApi>(`/api/shift-swap/approve/${requestId}`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    return normalizeShiftSwapRequest(request);
  },

  // Manager: reject with reason — Idempotency-Key prevents double-rejection on retry
  reject: async (requestId: string, reason: string) => {
    const request = await fetchApi<ShiftSwapRequestApi>(`/api/shift-swap/reject/${requestId}`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    return normalizeShiftSwapRequest(request);
  },

  // Doctor: withdraw pending request (cancels it)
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
