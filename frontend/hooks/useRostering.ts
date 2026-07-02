import { useState } from 'react';
import { API_URL } from '@/lib/config';
import { ShiftType } from '@/types';

interface SwapRequestApi {
  id: string;
  status: string;
  reason?: string;
  created_at: string;
  target_id: string;
  slot_id: string;
}

export interface RosteringSwapRequest {
  id: string;
  status: string;
  reason?: string;
  createdAt: string;
  targetId: string;
  slotId: string;
}

function normalizeSwapRequest(request: SwapRequestApi): RosteringSwapRequest {
  return {
    id: request.id,
    status: request.status,
    reason: request.reason,
    createdAt: request.created_at,
    targetId: request.target_id,
    slotId: request.slot_id,
  };
}

export function useRostering() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const getSchedule = async (doctorId: string, startDate: string, endDate: string) => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(
        `${API_URL}/api/rostering/schedule?doctor_id=${doctorId}&start_date=${startDate}&end_date=${endDate}`,
        { credentials: 'include' }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json() as Array<{slot_id: string, slot_date: string, shift: ShiftType, notes?: string, week_start?: string}>;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro');
      return null;
    } finally { setLoading(false); }
  };

  const getAvailableDoctors = async (slotDate: string, shift: ShiftType) => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(
        `${API_URL}/api/rostering/available-doctors?slot_date=${slotDate}&shift=${shift}`,
        { credentials: 'include' }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json() as Array<{doctor_id: string, full_name: string, email: string}>;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro');
      return null;
    } finally { setLoading(false); }
  };

  const createSwapRequest = async (slotId: string, targetDoctorId: string, reason?: string) => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`${API_URL}/api/shift-swap/request`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot_id: slotId, target_id: targetDoctorId, reason }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as { id: string; status: string };
      return {
        swap_request_id: data.id,
        status: data.status,
        message: 'Swap request created. Awaiting manager approval.',
      };
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro');
      return null;
    } finally { setLoading(false); }
  };

  const getSwapRequests = async (status?: string) => {
    setLoading(true); setError(null);
    try {
      const statusMap: Record<string, string> = {
        pending: 'PENDING_MANAGER',
        approved: 'APPROVED_MANUAL',
        rejected: 'REJECTED',
      };
      const apiStatus = status ? statusMap[status] ?? status : undefined;
      const url = `${API_URL}/api/rostering/swaps${apiStatus && apiStatus !== 'all' ? `?status=${apiStatus}` : ''}`;
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as SwapRequestApi[];
      return data.map(normalizeSwapRequest);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro');
      return null;
    } finally { setLoading(false); }
  };

  return { getSchedule, getAvailableDoctors, createSwapRequest, getSwapRequests, loading, error };
}
