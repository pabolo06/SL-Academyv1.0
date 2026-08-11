import Link from 'next/link';
import { ArrowRight, ShieldCheck, UsersRound } from 'lucide-react';
import type { MyTeamSummary, TeamAssignmentRole } from '@/types';
import { DoctorHomeBlockError } from './DoctorHomeBlockError';

interface MyTeamsCardProps {
  data?: MyTeamSummary;
  isLoading: boolean;
  error?: unknown;
  retry: () => void;
}

const ROLE_LABELS: Record<TeamAssignmentRole, string> = {
  lead: 'Liderança',
  member: 'Membro',
  supervisor: 'Supervisão',
  support: 'Apoio',
};

export function MyTeamsCard({ data, isLoading, error, retry }: MyTeamsCardProps) {
  const hasData = data !== undefined;

  return (
    <article className="min-w-0 rounded-[2rem] border border-[#eceef0] bg-white p-6 shadow-[0_24px_60px_-36px_rgba(4,19,41,0.45)] dark:border-white/10 dark:bg-[#0d1c32] sm:p-7">
      <div className="mb-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#00dce5]/10 text-[#047c82] dark:text-[#00dce5]">
            <UsersRound size={19} />
          </span>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
              Vínculos ativos
            </p>
            <h2 className="text-xl font-black tracking-tight text-[#041329] dark:text-white">Minhas equipes</h2>
          </div>
        </div>
        <Link href="/my-team" aria-label="Ver minhas equipes" className="text-[#047c82] transition hover:text-[#041329] dark:text-[#00dce5] dark:hover:text-white">
          <ArrowRight size={20} />
        </Link>
      </div>

      {isLoading && !hasData && (
        <div className="animate-pulse space-y-3" aria-label="Carregando minhas equipes">
          <div className="h-16 rounded-2xl bg-[#e8edf2] dark:bg-white/10" />
          <div className="h-16 rounded-2xl bg-[#e8edf2] dark:bg-white/10" />
        </div>
      )}

      {!hasData && Boolean(error) && (
        <DoctorHomeBlockError message="Equipes indisponíveis." retry={retry} />
      )}

      {hasData && Boolean(error) && (
        <DoctorHomeBlockError
          message="Não foi possível atualizar suas equipes. Exibindo os dados anteriores."
          retry={retry}
        />
      )}

      {hasData && data.teams.length === 0 && (
        <p className="rounded-2xl border border-dashed border-[#cfd6df] px-4 py-5 text-sm font-semibold text-[#76849f] dark:border-white/10 dark:text-[#b9c7e4]">
          Você ainda não possui vínculo ativo com uma equipe.
        </p>
      )}

      {hasData && data.teams.length > 0 && (
        <div className="space-y-3">
          {data.teams.map((team) => (
            <div key={team.id} className="min-w-0 rounded-2xl border border-[#eceef0] bg-[#f7f9fb] p-4 dark:border-white/10 dark:bg-[#041329]">
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words text-sm font-black text-[#041329] dark:text-white">{team.name}</p>
                  <p className="mt-1 break-words text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4]">
                    Setor: {team.sectorName ?? 'Não informado'}
                  </p>
                </div>
                {team.isPrimary && <ShieldCheck size={17} className="flex-shrink-0 text-[#047c82] dark:text-[#00dce5]" aria-label="Equipe primária" />}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-[#44474d] dark:bg-[#0d1c32] dark:text-[#b9c7e4]">
                  {ROLE_LABELS[team.myRole]}
                </span>
                {team.isPrimary && <span className="rounded-full bg-[#00dce5]/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-[#047c82] dark:text-[#00dce5]">Primária</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
