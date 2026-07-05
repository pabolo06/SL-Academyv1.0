'use client';

/**
 * useShiftSwapRealtime — Supabase Realtime hook for shift swap requests.
 *
 * S3.3: listens for INSERT + UPDATE events on `shift_swap_requests`
 * filtered by hospital_id. On INSERT shows a toast; on UPDATE calls
 * onStatusChange so the caller can invalidate its local state.
 */

import { useEffect, useRef } from 'react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { useToast } from '@/components/Toast';
import { normalizeShiftSwapRequest } from '@/lib/api/shift_swap';
import { ShiftSwapRequest, ShiftSwapRequestApi } from '@/types';

interface UseShiftSwapRealtimeOptions {
    hospitalId: string | undefined;
    enabled?: boolean;
    onStatusChange?: (updated: ShiftSwapRequest) => void;
}

export function useShiftSwapRealtime({
    hospitalId,
    enabled = true,
    onStatusChange,
}: UseShiftSwapRealtimeOptions) {
    const { showToast } = useToast();
    const showToastRef = useRef(showToast);
    const onStatusChangeRef = useRef(onStatusChange);
    showToastRef.current = showToast;
    onStatusChangeRef.current = onStatusChange;

    useEffect(() => {
        if (!enabled || !hospitalId || !isSupabaseConfigured()) return;

        const channel = supabase
            .channel(`swap-requests-${hospitalId}`)
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'shift_swap_requests',
                    filter: `hospital_id=eq.${hospitalId}`,
                },
                (payload) => {
                    const record = normalizeShiftSwapRequest(payload.new as ShiftSwapRequestApi);
                    showToastRef.current(
                        'info',
                        'Nova solicitação de troca de plantão',
                        `Médico solicitou troca para ${record.slotId}.`,
                    );
                },
            )
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'shift_swap_requests',
                    filter: `hospital_id=eq.${hospitalId}`,
                },
                (payload) => {
                    const updated = normalizeShiftSwapRequest(payload.new as ShiftSwapRequestApi);

                    // Notify consumers so they can remove/update the row without F5
                    onStatusChangeRef.current?.(updated);

                    const statusLabels: Record<string, string> = {
                        PENDING_PEER: 'Aguardando aceite do colega',
                        PENDING_MANAGER: 'Enviada para aprovação do gestor',
                        APPROVED_MANUAL: 'Aprovada manualmente',
                        APPROVED_AUTO: 'Autoaprovada (Elite)',
                        REJECTED: 'Rejeitada',
                        CANCELLED: 'Cancelada',
                    };
                    const label = statusLabels[updated.status];
                    if (label) {
                        const toastType = updated.status.startsWith('APPROVED')
                            ? 'success'
                            : updated.status.startsWith('PENDING')
                                ? 'info'
                                : 'error';
                        showToastRef.current(
                            toastType,
                            `Troca ${label.toLowerCase()}`,
                            `Status atualizado para: ${label}.`,
                        );
                    }
                },
            )
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [hospitalId, enabled]);
}
