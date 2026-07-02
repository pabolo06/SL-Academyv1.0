'use client';
import { useEffect, useState } from 'react';
import { useRostering } from '@/hooks/useRostering';
import { Calendar, Clock, ArrowLeftRight } from 'lucide-react';
import { ShiftType } from '@/types';

interface Slot { slot_id: string; slot_date: string; shift: ShiftType; notes?: string; }

interface MyScheduleTableProps {
  doctorId: string;
  onSwapClick: (slot: Slot) => void;
}

const SHIFT_LABELS: Record<string, string> = {
  morning: 'Manhã', afternoon: 'Tarde', night: 'Noite',
};

export function MyScheduleTable({ doctorId, onSwapClick }: MyScheduleTableProps) {
  const { getSchedule, loading, error } = useRostering();
  const [slots, setSlots] = useState<Slot[]>([]);

  useEffect(() => {
    const load = async () => {
      const today = new Date();
      const in4weeks = new Date(today.getTime() + 28 * 24 * 60 * 60 * 1000);
      const start = today.toISOString().split('T')[0];
      const end = in4weeks.toISOString().split('T')[0];
      const data = await getSchedule(doctorId, start, end);
      if (data) setSlots(data);
    };
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctorId]);

  if (loading) return <div className="flex items-center justify-center py-12"><div className="w-6 h-6 border-2 border-[#E9C349] border-t-transparent rounded-full animate-spin" /></div>;
  if (error) return <div className="p-4 text-red-500 text-sm">Erro ao carregar plantões: {error}</div>;

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500 dark:text-gray-400">Próximos 4 semanas</p>
      {slots.length === 0 ? (
        <div className="text-center py-12 text-gray-500 dark:text-gray-400">
          <Calendar className="mx-auto mb-2 opacity-40" size={32} />
          <p className="text-sm">Nenhum plantão agendado nos próximos 28 dias.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-white/5">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-300">Data</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-300">Turno</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-300">Observações</th>
                <th className="px-4 py-3 text-right font-medium text-gray-600 dark:text-gray-300">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-white/5">
              {slots.map((slot) => (
                <tr key={slot.slot_id} className="hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                  <td className="px-4 py-3 font-medium">
                    {new Date(slot.slot_date + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1">
                      <Clock size={13} className="opacity-50" />
                      {SHIFT_LABELS[slot.shift] ?? slot.shift}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500 dark:text-gray-400">{slot.notes ?? '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => onSwapClick(slot)}
                      className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md bg-[#E9C349]/10 text-[#E9C349] hover:bg-[#E9C349]/20 transition-colors font-medium"
                    >
                      <ArrowLeftRight size={12} />
                      Solicitar Troca
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
