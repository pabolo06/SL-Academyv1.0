import Link from 'next/link';
import { ArrowRight, CalendarDays, Clock3, MapPin } from 'lucide-react';
import type { NextShiftResponse } from '@/types';
import { DoctorHomeBlockError } from './DoctorHomeBlockError';

interface NextShiftCardProps {
  data?: NextShiftResponse;
  isLoading: boolean;
  error?: unknown;
  retry: () => void;
}

const SHIFT_LABELS: Record<string, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  cinderela: 'Cinderela',
  night: 'Noite',
};

function formatDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Date(year, month - 1, day).toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  });
}

export function NextShiftCard({ data, isLoading, error, retry }: NextShiftCardProps) {
  const hasData = data !== undefined;

  return (
    <article className="min-w-0 rounded-[2rem] border border-[#eceef0] bg-white p-6 shadow-[0_24px_60px_-36px_rgba(4,19,41,0.45)] dark:border-white/10 dark:bg-[#0d1c32] sm:p-7">
      <div className="mb-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#041329] text-[#00dce5] dark:bg-[#00dce5]/10">
            <CalendarDays size={19} />
          </span>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
              Escala
            </p>
            <h2 className="text-xl font-black tracking-tight text-[#041329] dark:text-white">Próximo plantão</h2>
          </div>
        </div>
        <Link href="/shifts" aria-label="Ver minha escala" className="text-[#047c82] transition hover:text-[#041329] dark:text-[#00dce5] dark:hover:text-white">
          <ArrowRight size={20} />
        </Link>
      </div>

      {isLoading && !hasData && (
        <div className="animate-pulse space-y-3" aria-label="Carregando próximo plantão">
          <div className="h-6 w-3/4 rounded bg-[#e8edf2] dark:bg-white/10" />
          <div className="h-4 w-1/2 rounded bg-[#e8edf2] dark:bg-white/10" />
          <div className="h-4 w-2/3 rounded bg-[#e8edf2] dark:bg-white/10" />
        </div>
      )}

      {!hasData && Boolean(error) && (
        <DoctorHomeBlockError message="Escala indisponível." retry={retry} />
      )}

      {hasData && Boolean(error) && (
        <DoctorHomeBlockError
          message="Não foi possível atualizar a escala. Exibindo os dados anteriores."
          retry={retry}
        />
      )}

      {hasData && !data.slot && (
        <div className="rounded-2xl border border-dashed border-[#cfd6df] px-4 py-5 dark:border-white/10">
          <p className="text-sm font-black text-[#041329] dark:text-white">Nenhum plantão futuro publicado.</p>
          <p className="mt-1 text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4]">Sua próxima escala aparecerá aqui quando estiver disponível.</p>
        </div>
      )}

      {hasData && data.slot && (
        <div className="space-y-4">
          <div>
            <p className="text-lg font-black capitalize text-[#041329] dark:text-white">{formatDate(data.slot.slotDate)}</p>
            <p className="mt-1 inline-flex items-center gap-2 text-sm font-black text-[#8a6a00] dark:text-[#E9C349]">
              <Clock3 size={15} />
              {SHIFT_LABELS[data.slot.shift] ?? data.slot.shift}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <p className="min-w-0 break-words font-bold text-[#44474d] dark:text-[#b9c7e4]">
              <span className="font-black text-[#041329] dark:text-white">Equipe:</span>{' '}
              {data.slot.team.name ?? 'Não informada'}
            </p>
            {data.slot.sector.name && (
              <p className="min-w-0 break-words font-bold text-[#44474d] dark:text-[#b9c7e4]">
                <span className="font-black text-[#041329] dark:text-white">Setor:</span>{' '}
                {data.slot.sector.name}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs font-bold text-[#76849f] dark:text-[#b9c7e4]">
            <MapPin size={14} />
            Escala publicada pelo hospital
          </div>
        </div>
      )}
    </article>
  );
}
