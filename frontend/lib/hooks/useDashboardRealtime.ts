'use client';

import { useEffect, useRef } from 'react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

interface UseDashboardRealtimeOptions {
    hospitalId: string | undefined;
    enabled?: boolean;
    onChange: () => void;
}

/**
 * Subscribes to tables that feed the manager dashboard KPIs:
 * - indicators (financeiro, retenção, glosas)
 * - burnout_alerts (saúde ocupacional)
 * - test_attempts (engajamento / proficiência)
 *
 * Debounces multiple changes within 600ms into a single onChange call
 * so a burst of inserts (ex: importação de indicadores) não dispare N reloads.
 */
export function useDashboardRealtime({
    hospitalId,
    enabled = true,
    onChange,
}: UseDashboardRealtimeOptions) {
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    useEffect(() => {
        if (!enabled || !hospitalId || !isSupabaseConfigured()) return;

        let timer: ReturnType<typeof setTimeout> | null = null;
        const trigger = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => onChangeRef.current(), 600);
        };

        const channel = supabase
            .channel(`mgr-dashboard-${hospitalId}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'indicators',
                    filter: `hospital_id=eq.${hospitalId}`,
                },
                trigger,
            )
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'burnout_alerts',
                    filter: `hospital_id=eq.${hospitalId}`,
                },
                trigger,
            )
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'test_attempts',
                },
                trigger,
            )
            .subscribe();

        return () => {
            if (timer) clearTimeout(timer);
            supabase.removeChannel(channel);
        };
    }, [hospitalId, enabled]);
}
