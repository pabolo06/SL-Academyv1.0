import Link from 'next/link';
import { ArrowRight, RotateCcw } from 'lucide-react';
import type { MyRecertificationTask } from '@/types';

interface RecertificationCardProps {
  tasks?: MyRecertificationTask[];
}

function formatDueDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Date(year, month - 1, day).toLocaleDateString('pt-BR');
}

function isOverdue(value: string): boolean {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return value.slice(0, 10) < todayIso;
}

/**
 * Recertification due after 180 days without a passing post-test in a track.
 * Shown only when something is pending: an empty or failed lookup keeps the
 * home clean instead of adding another empty block.
 */
export function RecertificationCard({ tasks }: RecertificationCardProps) {
  if (!tasks || tasks.length === 0) return null;

  return (
    <article className="min-w-0 rounded-[2rem] border border-[#E9C349]/40 bg-white p-6 shadow-[0_24px_60px_-36px_rgba(4,19,41,0.45)] dark:border-[#E9C349]/30 dark:bg-[#0d1c32] sm:p-7">
      <div className="mb-5 flex items-center gap-3">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-[#E9C349]/15 text-[#9a7a14] dark:text-[#E9C349]">
          <RotateCcw size={19} />
        </span>
        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
            Certificação vencida
          </p>
          <h2 className="text-xl font-black tracking-tight text-[#041329] dark:text-white">
            Reciclagem pendente
          </h2>
        </div>
      </div>

      <p className="mb-4 text-sm font-semibold text-[#44474d] dark:text-slate-300">
        Faz mais de 180 dias que você foi aprovado no pós-teste destas trilhas. Refaça o pós-teste
        para renovar a certificação.
      </p>

      <ul className="space-y-3">
        {tasks.map((task) => {
          const overdue = isOverdue(task.due_date);
          return (
            <li key={task.id}>
              <Link
                href={`/tracks/${task.track_id}`}
                className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-[#eceef0] bg-[#f7f9fb] p-4 transition hover:border-[#E9C349]/60 dark:border-white/10 dark:bg-[#041329]"
              >
                <span className="min-w-0">
                  <span className="block break-words text-sm font-black text-[#041329] dark:text-white">
                    {task.tracks?.title ?? 'Trilha'}
                  </span>
                  <span
                    className={`mt-1 block text-xs font-semibold ${
                      overdue ? 'text-[#ba1a1a]' : 'text-[#76849f] dark:text-[#b9c7e4]'
                    }`}
                  >
                    {overdue ? 'Prazo vencido em ' : 'Refaça até '}
                    {formatDueDate(task.due_date)}
                  </span>
                </span>
                <ArrowRight size={18} className="flex-shrink-0 text-[#9a7a14] dark:text-[#E9C349]" />
              </Link>
            </li>
          );
        })}
      </ul>
    </article>
  );
}
