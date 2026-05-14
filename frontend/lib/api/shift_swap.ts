import { fetchApi } from './client';
import { ShiftSwapRequest, SwapConstraintWarning } from '@/types';

interface DoctorInfo {
  id: string;
  full_name: string;
}

interface SwapConstraintsResult {
  is_valid: boolean;
  warnings: SwapConstraintWarning[];
}

type BatchConstraintsResult = Record<string, SwapConstraintsResult>;

export const shiftSwapApi = {
  // Doctor: create a swap request
  createRequest: (data: { slot_id: string; target_id: string; reason?: string }) =>
    fetchApi<ShiftSwapRequest>('/api/shift-swap/request', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Doctor: my submitted requests
  getMyRequests: () =>
    fetchApi<ShiftSwapRequest[]>('/api/shift-swap/my-requests'),

  // Doctor: requests targeting me
  getIncoming: () =>
    fetchApi<ShiftSwapRequest[]>('/api/shift-swap/incoming'),

  // Manager: all pending
  getPending: () =>
    fetchApi<ShiftSwapRequest[]>('/api/shift-swap/pending'),

  // Available doctors for a slot
  getAvailableDoctors: (slotId: string) =>
    fetchApi<DoctorInfo[]>(`/api/shift-swap/available-doctors/${slotId}`),

  // Manager: approve — Idempotency-Key prevents double-approval on retry
  approve: (requestId: string) =>
    fetchApi<ShiftSwapRequest>(`/api/shift-swap/approve/${requestId}`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    }),

  // Manager: reject with reason — Idempotency-Key prevents double-rejection on retry
  reject: (requestId: string, reason: string) =>
    fetchApi<ShiftSwapRequest>(`/api/shift-swap/reject/${requestId}`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    }),

  // Doctor: withdraw pending request (cancels it)
  withdraw: (requestId: string) =>
    fetchApi<undefined>(`/api/shift-swap/request/${requestId}`, { method: 'DELETE' }),

  // Doctor: permanently delete a completed request from history
  deleteHistory: (requestId: string) =>
    fetchApi<undefined>(`/api/shift-swap/history/${requestId}`, { method: 'DELETE' }),

  // Manager: S5.3 — Hard Rules evaluation for a specific request
  getConstraints: (requestId: string) =>
    fetchApi<SwapConstraintsResult>(`/api/shift-swap/${requestId}/constraints`),

  // Manager: M-06 — batch Hard Rules evaluation (eliminates N+1 in PendingSwapsTable)
  batchConstraints: (requestIds: string[]) =>
    fetchApi<BatchConstraintsResult>('/api/shift-swap/batch-constraints', {
      method: 'POST',
      body: JSON.stringify(requestIds),
    }),
};
