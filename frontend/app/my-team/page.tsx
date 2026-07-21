'use client';

import useSWR from 'swr';
import { AlertCircle, RefreshCw, UserRoundCheck } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { MyTeamCard, MyTeamSkeleton } from '@/components/my-team';
import { teamsApi } from '@/lib/api/teams';
import { useAuth } from '@/lib/hooks/useAuth';
import type { MyTeamItem, MyTeamResponse } from '@/types';

function formatApiDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return new Date(year, month - 1, day).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function sortTeams(teams: MyTeamItem[]): MyTeamItem[] {
  return [...teams].sort((a, b) => {
    if (a.isPrimary === b.isPrimary) return a.name.localeCompare(b.name, 'pt-BR');
    return a.isPrimary ? -1 : 1;
  });
}

export default function MyTeamPage() {
  const { user } = useAuth();
  const {
    data,
    error,
    isLoading,
    mutate,
    isValidating,
  } = useSWR<MyTeamResponse>('my-team', () => teamsApi.getMyTeam(), {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });

  const teams = data ? sortTeams(data.teams) : [];

  return (
    <DashboardLayout requiredRole="doctor">
      <div className="mx-auto max-w-7xl space-y-6 pb-16">
        <section className="relative min-w-0 overflow-hidden rounded-[2rem] border border-[#eceef0] bg-white p-6 shadow-[0_24px_60px_-34px_rgba(4,19,41,0.45)] dark:border-white/10 dark:bg-[#0d1c32] sm:p-7">
          <div className="absolute inset-x-0 top-0 h-1 bg-[#00dce5]" />
          <div className="flex min-w-0 flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <div className="mb-3 flex items-center gap-2">
                <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-[#041329] text-[#00dce5] shadow-[0_14px_30px_-22px_rgba(4,19,41,0.9)] dark:bg-[#00dce5]/10">
                  <UserRoundCheck size={20} />
                </span>
                <span className="text-xs font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
                  Minha equipe
                </span>
              </div>
              <h1 className="break-words text-3xl font-black tracking-tight text-[#041329] dark:text-white sm:text-4xl">
                Equipes médicas ativas
              </h1>
              <p className="mt-3 max-w-2xl text-sm font-semibold leading-relaxed text-[#76849f] dark:text-[#b9c7e4]">
                Composição operacional permitida e escala publicada por equipe para a data retornada pelo hospital.
              </p>
            </div>

            <div className="flex flex-col gap-2 rounded-2xl border border-[#eceef0] bg-[#f7f9fb] px-4 py-3 dark:border-white/10 dark:bg-[#041329] md:items-end">
              <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
                Data da API
              </span>
              <span className="text-sm font-black text-[#041329] dark:text-white">
                {data?.date ? formatApiDate(data.date) : 'Carregando'}
              </span>
            </div>
          </div>
        </section>

        {isLoading && (
          <div className="space-y-4">
            <MyTeamSkeleton />
            <MyTeamSkeleton />
          </div>
        )}

        {!isLoading && error && (
          <section className="rounded-[2rem] border border-red-200 bg-red-50 p-6 shadow-[0_20px_50px_-34px_rgba(220,38,38,0.65)] dark:border-red-500/30 dark:bg-red-500/10">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <AlertCircle className="mt-0.5 flex-shrink-0 text-red-600 dark:text-red-300" size={20} />
                <div className="min-w-0">
                  <h2 className="text-base font-black text-red-900 dark:text-red-100">
                    Não foi possível carregar sua equipe.
                  </h2>
                  <p className="mt-1 text-sm font-semibold text-red-700 dark:text-red-200">
                    Tente novamente sem sair desta tela.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => mutate()}
                disabled={isValidating}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-red-600 px-4 py-2.5 text-sm font-black text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw size={16} className={isValidating ? 'animate-spin' : ''} />
                Tentar novamente
              </button>
            </div>
          </section>
        )}

        {!isLoading && !error && teams.length === 0 && (
          <section className="rounded-[2rem] border border-dashed border-[#cfd6df] bg-white p-8 text-center shadow-[0_24px_60px_-40px_rgba(4,19,41,0.35)] dark:border-white/15 dark:bg-[#0d1c32]">
            <p className="text-base font-black text-[#041329] dark:text-white">
              Você ainda não possui equipes ativas neste hospital.
            </p>
          </section>
        )}

        {!isLoading && !error && teams.length > 0 && (
          <div className="grid grid-cols-1 gap-4">
            {teams.map((team) => (
              <MyTeamCard key={team.id} team={team} currentDoctorId={user?.id} />
            ))}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
