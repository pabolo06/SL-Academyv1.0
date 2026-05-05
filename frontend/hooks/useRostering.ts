import { useState } from 'react';
import { API_URL } from '@/lib/config';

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
      return await res.json() as Array<{slot_id: string, slot_date: string, shift: string, notes?: string, week_start?: string}>;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro');
      return null;
    } finally { setLoading(false); }
  };

  const getAvailableDoctors = async (slotDate: string, shift: string) => {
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
      const res = await fetch(`${API_URL}/api/rostering/swaps`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot_id: slotId, target_doctor_id: targetDoctorId, reason }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json() as {swap_request_id: string, status: string, message: string};
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro');
      return null;
    } finally { setLoading(false); }
  };

  const getSwapRequests = async (status?: string) => {
    setLoading(true); setError(null);
    try {
      const url = `${API_URL}/api/rostering/swaps${status && status !== 'all' ? `?status=${status}` : ''}`;
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json() as Array<{id: string, status: string, reason?: string, created_at: string, target_id: string, slot_id: string}>;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro');
      return null;
    } finally { setLoading(false); }
  };

  return { getSchedule, getAvailableDoctors, createSwapRequest, getSwapRequests, loading, error };
}
