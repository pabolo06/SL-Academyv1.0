import Link from 'next/link';
import { ArrowRight, Clock3, MessageSquare } from 'lucide-react';
import type { Doubt } from '@/types';
import { DoctorHomeBlockError } from './DoctorHomeBlockError';

interface PendingDoubtCardProps {
  doubt?: Doubt;
  hasLoadedData?: boolean;
  isLoading: boolean;
  error?: unknown;
  retry: () => void;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
  });
}

function CardShell({ children }: { children: React.ReactNode }) {
  return (
    <article className="min-w-0 rounded-[2rem] border border-[#eceef0] bg-white p-6 shadow-[0_24px_60px_-36px_rgba(4,19,41,0.45)] dark:border-white/10 dark:bg-[#0d1c32] sm:p-7">
      {children}
    </article>
  );
}

export function PendingDoubtCard({ doubt, hasLoadedData, isLoading, error, retry }: PendingDoubtCardProps) {
  const pendingDoubt = doubt?.status === 'pending' ? doubt : undefined;
  const hasData = pendingDoubt !== undefined;
  const hasLoadedDoubtData = hasLoadedData ?? doubt !== undefined;

  return (
    <CardShell>
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-[#E9C349]/15 text-[#8a6a00] dark:text-[#E9C349]">
            <MessageSquare size={19} />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
              Acompanhamento
            </p>
            <h2 className="text-xl font-black tracking-tight text-[#041329] dark:text-white">
              Dúvida pendente
            </h2>
          </div>
        </div>
        <Link
          href="/doubts"
          aria-label="Abrir minhas dúvidas"
          className="flex-shrink-0 text-[#8a6a00] transition hover:text-[#041329] dark:text-[#E9C349] dark:hover:text-white"
        >
          <ArrowRight size={20} />
        </Link>
      </div>

      {isLoading && !hasLoadedDoubtData && (
        <div className="mt-5 animate-pulse space-y-3" aria-label="Carregando dúvida pendente">
          <div className="h-5 w-28 rounded bg-[#e8edf2] dark:bg-white/10" />
          <div className="h-4 w-full rounded bg-[#e8edf2] dark:bg-white/10" />
          <div className="h-4 w-4/5 rounded bg-[#e8edf2] dark:bg-white/10" />
        </div>
      )}

      {!hasLoadedDoubtData && Boolean(error) && (
        <div className="mt-5">
          <DoctorHomeBlockError message="Não foi possível carregar sua dúvida." retry={retry} />
        </div>
      )}

      {hasLoadedDoubtData && Boolean(error) && (
        <div className="mt-5">
          <DoctorHomeBlockError
            message="Não foi possível atualizar sua dúvida. Exibindo os dados anteriores."
            retry={retry}
          />
        </div>
      )}

      {!hasData && (hasLoadedDoubtData || !error) && (
        <p className="mt-5 rounded-2xl border border-dashed border-[#cfd6df] px-4 py-5 text-sm font-semibold text-[#76849f] dark:border-white/10 dark:text-[#b9c7e4]">
          Não há dúvidas aguardando resposta
        </p>
      )}

      {hasData && pendingDoubt && (
        <div className="mt-5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">
              Status: Pendente
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#76849f] dark:text-[#b9c7e4]">
              <Clock3 size={13} />
              {formatDate(pendingDoubt.created_at)}
            </span>
          </div>
          <p className="mt-4 break-words text-sm font-bold leading-relaxed text-[#041329] dark:text-white">
            {pendingDoubt.ai_summary || pendingDoubt.text}
          </p>
          <Link
            href="/doubts"
            className="mt-4 inline-flex min-h-10 items-center gap-2 text-sm font-black text-[#8a6a00] hover:underline dark:text-[#E9C349]"
          >
            Ver minhas dúvidas
            <ArrowRight size={15} />
          </Link>
        </div>
      )}
    </CardShell>
  );
}
