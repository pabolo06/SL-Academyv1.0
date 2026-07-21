import type { MyTeamMember } from '@/types';

const ROLE_LABELS: Record<string, string> = {
  lead: 'Liderança',
  member: 'Membro',
  resident: 'Residente',
  fellow: 'Fellow',
};

const STATUS_LABELS: Record<MyTeamMember['todayStatus'], string> = {
  on_shift: 'Em plantão hoje',
  off_shift: 'Fora da escala hoje',
};

interface TeamMembersListProps {
  members: MyTeamMember[];
}

export function TeamMembersList({ members }: TeamMembersListProps) {
  if (members.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-[#cfd6df] bg-white px-4 py-3 text-sm font-semibold text-[#76849f] dark:border-white/10 dark:bg-[#0d1c32] dark:text-[#b9c7e4]">
        Nenhum membro disponível para exibição.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {members.map((member) => (
        <div
          key={member.doctorId}
          className="flex min-w-0 flex-col gap-2 rounded-2xl border border-[#eceef0] bg-white p-4 dark:border-white/10 dark:bg-[#0d1c32] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <p className="break-words text-sm font-black text-[#041329] dark:text-white">
              {member.doctorName}
            </p>
            <p className="mt-1 text-xs font-bold text-[#76849f] dark:text-[#b9c7e4]">
              {ROLE_LABELS[member.role] ?? member.role}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {member.isPrimary && (
              <span className="rounded-full bg-[#E9C349]/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-[#8a6a00] dark:text-[#E9C349]">
                Primária
              </span>
            )}
            {member.todayStatus && (
              <span className="rounded-full bg-[#00dce5]/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-[#047c82] dark:text-[#00dce5]">
                {STATUS_LABELS[member.todayStatus]}
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
