import { fetchApi } from './client';
import { ShiftSwapRequest } from '@/types';

interface DoctorInfo {
  id: string;
  full_name: string;
}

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

  // Manager: approve
  approve: (requestId: string) =>
    fetchApi<ShiftSwapRequest>(`/api/shift-swap/approve/${requestId}`, { method: 'POST' }),

  // Manager: reject with reason
  reject: (requestId: string, reason: string) =>
    fetchApi<ShiftSwapRequest>(`/api/shift-swap/reject/${requestId}`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Doctor: withdraw pending request
  withdraw: (requestId: string) =>
    fetchApi<undefined>(`/api/shift-swap/request/${requestId}`, { method: 'DELETE' }),
};
