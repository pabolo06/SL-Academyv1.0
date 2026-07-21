import { ShieldCheck, UsersRound } from 'lucide-react';
import type { MyTeamItem } from '@/types';
import { TeamMembersList } from './TeamMembersList';
import { TodayTeamSchedule } from './TodayTeamSchedule';

const ROLE_LABELS: Record<string, string> = {
  lead: 'Liderança',
  member: 'Membro',
  resident: 'Residente',
  fellow: 'Fellow',
};

interface MyTeamCardProps {
  team: MyTeamItem;
  currentDoctorId?: string | null;
}

export function MyTeamCard({ team, currentDoctorId }: MyTeamCardProps) {
  return (
    <article
      className={`min-w-0 rounded-[2rem] border bg-white p-5 shadow-[0_24px_60px_-36px_rgba(4,19,41,0.4)] dark:bg-[#0d1c32] sm:p-6 ${
        team.isPrimary
          ? 'border-[#00dce5]/50 dark:border-[#00dce5]/40'
          : 'border-[#eceef0] dark:border-white/10'
      }`}
    >
      <div className="flex min-w-0 flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#041329] px-3 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-white dark:bg-white dark:text-[#041329]">
              <UsersRound size={12} />
              Equipe
            </span>
            {team.isPrimary && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#00dce5]/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-[#047c82] dark:text-[#00dce5]">
                <ShieldCheck size={12} />
                Primária
              </span>
            )}
          </div>
          <h2 className="break-words text-2xl font-black tracking-tight text-[#041329] dark:text-white">
            {team.name}
          </h2>
          <p className="mt-2 break-words text-sm font-semibold text-[#76849f] dark:text-[#b9c7e4]">
            <span className="font-black text-[#041329] dark:text-white">Setor:</span>{' '}
            {team.sectorName ?? 'Sem setor informado'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 md:justify-end">
          <span className="rounded-full border border-[#eceef0] bg-[#f7f9fb] px-3 py-1.5 text-xs font-black text-[#041329] dark:border-white/10 dark:bg-[#041329] dark:text-white">
            Minha função: {ROLE_LABELS[team.myRole] ?? team.myRole}
          </span>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <section className="min-w-0 rounded-2xl border border-[#eceef0] bg-[#f7f9fb] p-4 dark:border-white/10 dark:bg-[#041329]">
          <h3 className="mb-3 text-xs font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
            Composição
          </h3>
          <TeamMembersList members={team.members} />
        </section>

        <section className="min-w-0 rounded-2xl border border-[#eceef0] bg-[#f7f9fb] p-4 dark:border-white/10 dark:bg-[#041329]">
          <h3 className="mb-3 text-xs font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
            Escala de hoje
          </h3>
          <TodayTeamSchedule slots={team.todaySlots} currentDoctorId={currentDoctorId} />
        </section>
      </div>
    </article>
  );
}
