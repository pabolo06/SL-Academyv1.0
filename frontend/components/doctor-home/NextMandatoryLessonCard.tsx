import Link from 'next/link';
import { ArrowUpRight, BookOpen, CheckCircle2, Clock3 } from 'lucide-react';
import type { MandatoryNextLessonResponse } from '@/types';
import { DoctorHomeBlockError } from './DoctorHomeBlockError';

interface NextMandatoryLessonCardProps {
  data?: MandatoryNextLessonResponse;
  isLoading: boolean;
  error?: unknown;
  retry: () => void;
}

function formatDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Date(year, month - 1, day).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} min`;
}

function CardShell({ children }: { children: React.ReactNode }) {
  return (
    <article className="min-w-0 rounded-[2rem] border border-[#eceef0] bg-white p-6 shadow-[0_24px_60px_-36px_rgba(4,19,41,0.45)] dark:border-white/10 dark:bg-[#0d1c32] sm:p-7">
      {children}
    </article>
  );
}

export function NextMandatoryLessonCard({
  data,
  isLoading,
  error,
  retry,
}: NextMandatoryLessonCardProps) {
  const hasData = data !== undefined;

  if (isLoading && !hasData) {
    return (
      <CardShell>
        <div className="animate-pulse space-y-5" aria-label="Carregando próxima aula">
          <div className="h-4 w-40 rounded bg-[#e8edf2] dark:bg-white/10" />
          <div className="h-9 w-3/4 rounded bg-[#e8edf2] dark:bg-white/10" />
          <div className="h-4 w-1/2 rounded bg-[#e8edf2] dark:bg-white/10" />
          <div className="h-11 w-36 rounded-xl bg-[#e8edf2] dark:bg-white/10" />
        </div>
      </CardShell>
    );
  }

  if (!data && error) {
    return (
      <CardShell>
        <DoctorHomeBlockError message="Não foi possível carregar a próxima aula." retry={retry} />
      </CardShell>
    );
  }

  if (!data || data.lesson === null) {
    return (
      <CardShell>
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-[#00dce5]/10 text-[#047c82] dark:text-[#00dce5]">
            <CheckCircle2 size={24} />
          </div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#047c82] dark:text-[#00dce5]">
              Próxima aula obrigatória
            </p>
            <h2 className="mt-2 text-xl font-black tracking-tight text-[#041329] dark:text-white">
              Nenhuma pendência no momento
            </h2>
            <p className="mt-2 text-sm font-semibold leading-relaxed text-[#76849f] dark:text-[#b9c7e4]">
              Não há campanha obrigatória ativa atribuída a você agora.
            </p>
          </div>
        </div>
      </CardShell>
    );
  }

  const { lesson } = data;
  const requiresPostTest = data.completionMethod === 'post_test';

  return (
    <CardShell>
      {Boolean(error) && (
        <DoctorHomeBlockError
          message="Não foi possível atualizar a próxima aula. Exibindo os dados anteriores."
          retry={retry}
        />
      )}
      <div className="flex min-w-0 flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] text-[#047c82] dark:text-[#00dce5]">
              <BookOpen size={14} />
              Próxima aula obrigatória
            </span>
            {data.isOverdue && (
              <span className="rounded-full bg-red-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-red-700 dark:bg-red-500/15 dark:text-red-200">
                Vencida
              </span>
            )}
          </div>
          <p className="mt-3 text-sm font-bold text-[#76849f] dark:text-[#b9c7e4]">{data.track.title}</p>
          <h2 className="mt-1 break-words text-2xl font-black tracking-tight text-[#041329] dark:text-white sm:text-3xl">
            {lesson.title}
          </h2>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-bold text-[#76849f] dark:text-[#b9c7e4]">
            <span className="inline-flex items-center gap-2">
              <Clock3 size={14} />
              {formatDuration(lesson.durationSeconds)}
            </span>
            <span className={data.isOverdue ? 'font-black text-red-700 dark:text-red-200' : ''}>
              Prazo: {formatDate(data.applicableDueDate)}
            </span>
          </div>
        </div>

        <Link
          href={data.startUrl}
          className="inline-flex min-h-11 flex-shrink-0 items-center justify-center gap-2 rounded-xl bg-[#041329] px-5 py-3 text-sm font-black text-white transition hover:bg-[#00dce5] hover:text-[#041329] dark:bg-[#00dce5] dark:text-[#041329] dark:hover:bg-white"
        >
          {requiresPostTest ? 'Iniciar tentativa' : 'Concluir aula'}
          <ArrowUpRight size={16} />
        </Link>
      </div>
    </CardShell>
  );
}
