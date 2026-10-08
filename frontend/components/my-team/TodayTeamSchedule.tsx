import { Clock3 } from 'lucide-react';
import type { MyTeamSlot } from '@/types';

const SHIFT_LABELS: Record<string, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  cinderela: 'Cinderela',
  night: 'Noite',
};

function formatSlotDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return new Date(year, month - 1, day).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatTimeRange(slot: MyTeamSlot): string {
  if (slot.startTime && slot.endTime) return `${slot.startTime} - ${slot.endTime}`;
  if (slot.startTime) return `Início ${slot.startTime}`;
  if (slot.endTime) return `Até ${slot.endTime}`;
  return 'Horário não informado';
}

interface TodayTeamScheduleProps {
  slots: MyTeamSlot[];
  currentDoctorId?: string | null;
}

export function TodayTeamSchedule({ slots, currentDoctorId }: TodayTeamScheduleProps) {
  if (slots.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-[#cfd6df] bg-white px-4 py-3 text-sm font-semibold text-[#76849f] dark:border-white/10 dark:bg-[#0d1c32] dark:text-[#b9c7e4]">
        Nenhum plantão publicado para esta equipe na data informada.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {slots.map((slot) => {
        const isMine = Boolean(currentDoctorId && slot.doctorId === currentDoctorId);
        const shiftLabel = SHIFT_LABELS[slot.shiftType] ?? slot.shiftType;

        return (
          <div
            key={slot.id}
            className="flex min-w-0 flex-col gap-3 rounded-2xl border border-[#eceef0] bg-white p-4 dark:border-white/10 dark:bg-[#0d1c32] sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-[#041329] text-[#00dce5] dark:bg-[#00dce5]/10">
                <Clock3 size={18} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="break-words text-sm font-black text-[#041329] dark:text-white">
                    {slot.doctorName}
                  </p>
                  {isMine && (
                    <span className="rounded-full bg-[#00dce5]/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.16em] text-[#047c82] dark:text-[#00dce5]">
                      Meu plantão
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs font-bold text-[#76849f] dark:text-[#b9c7e4]">
                  {formatSlotDate(slot.slotDate)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <span className="rounded-full bg-[#E9C349]/15 px-3 py-1 text-xs font-black text-[#8a6a00] dark:text-[#E9C349]">
                {shiftLabel}
              </span>
              <span className="rounded-full bg-[#f7f9fb] px-3 py-1 text-xs font-bold text-[#44474d] dark:bg-[#041329] dark:text-[#b9c7e4]">
                {formatTimeRange(slot)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
