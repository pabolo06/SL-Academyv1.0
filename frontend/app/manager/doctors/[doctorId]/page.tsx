'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, CalendarDays, Loader2, Plus, UserRound } from 'lucide-react';
import { useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { InterventionDrawer } from '@/components/manager/InterventionDrawer';
import { ManagerAiActions } from '@/components/manager/ManagerAiActions';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDoctorDossier } from '@/lib/hooks/useManagerData';
import { formatCriticality, formatRiskLevel } from '@/lib/domain-labels';
import type {
  ApiRiskLevel,
  DoctorDossier,
  InterventionCreate,
  ManagerAIInterventionSuggestionResult,
} from '@/types';

const RISK_CLASS: Record<ApiRiskLevel, string> = {
  high: 'bg-red-50 text-red-700 ring-red-200',
  medium: 'bg-amber-50 text-amber-700 ring-amber-200',
  low: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

function formatDate(value?: string | null): string {
  if (!value) return 'Sem data';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }).format(new Date(value));
}

function EmptySection({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-5 text-sm font-semibold text-slate-500 dark:border-white/10 dark:bg-[#041329] dark:text-slate-400">
      {text}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
      <h2 className="mb-4 text-xs font-black uppercase tracking-[0.25em] text-slate-500 dark:text-slate-400">
        {title}
      </h2>
      {children}
    </section>
  );
}

function DoctorDossierContent({
  dossier,
  hospitalName,
  onCreate,
}: {
  dossier: DoctorDossier;
  hospitalName: string;
  onCreate: (draft: InterventionCreate) => void;
}) {
  const canCreateIntervention = Boolean(dossier.primary_team?.id);

  return (
    <>
      <header className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-white/10 dark:bg-[#0d1c32]">
        <Link href="/manager/cockpit" className="mb-4 inline-flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
          <ArrowLeft size={14} />
          Cockpit
        </Link>
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-700 dark:bg-[#041329] dark:text-[#E9C349]">
              <UserRound size={22} />
            </div>
            <h1 className="text-3xl font-black text-slate-950 dark:text-white">{dossier.doctor.name}</h1>
            <p className="mt-2 text-sm font-semibold text-slate-500 dark:text-slate-300">
              {hospitalName} · {dossier.primary_team?.name ?? 'Sem equipe principal'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className={`rounded-full px-3 py-1 text-xs font-black uppercase tracking-widest ring-1 ${RISK_CLASS[dossier.risk_level]}`}>
              Risco {formatRiskLevel(dossier.risk_level)}
            </span>
            <button
              type="button"
              disabled={!canCreateIntervention}
              onClick={() => {
                if (!dossier.primary_team?.id) return;
                onCreate({
                  teamId: dossier.primary_team.id,
                  doctorId: dossier.doctor.id,
                  originType: 'doctor_dossier',
                  title: `Intervenção educacional: ${dossier.doctor.name}`,
                });
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-black uppercase tracking-widest text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 dark:bg-[#E9C349] dark:text-[#041329]"
            >
              <Plus size={14} />
              Criar intervenção
            </button>
          </div>
        </div>
      </header>

      <ManagerAiActions
        suggestionRequest={
          dossier.primary_team?.id
            ? {
                source_type: 'doctor_dossier',
                team_id: dossier.primary_team.id,
                doctor_id: dossier.doctor.id,
                factors: dossier.risk_factors,
              }
            : null
        }
        summaryRequest={{
          source_type: 'doctor_dossier',
          team_id: dossier.primary_team?.id,
          factors: dossier.risk_factors,
        }}
        onSuggestionReady={(result: ManagerAIInterventionSuggestionResult) =>
          onCreate({
            teamId: result.team_id,
            doctorId: result.doctor_id ?? dossier.doctor.id,
            originType: result.origin_type,
            title: result.title,
            description: result.description,
            dueDate: result.due_date ?? undefined,
          })
        }
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Fatores de risco">
          {dossier.risk_factors.length === 0 ? (
            <EmptySection text="Nenhum fator retornado para este profissional." />
          ) : (
            <div className="space-y-3">
              {dossier.risk_factors.map((factor) => (
                <article key={`${factor.type}-${factor.label}`} className="rounded-xl bg-slate-50 p-4 dark:bg-[#041329]">
                  <div className="flex justify-between gap-3">
                    <p className="font-black text-slate-950 dark:text-white">{factor.label}</p>
                    <span className="text-xs font-black text-slate-500">score {factor.score}</span>
                  </div>
                  {factor.evidences.length > 0 && (
                    <ul className="mt-3 space-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      {factor.evidences.map((evidence) => (
                        <li key={`${evidence.source}-${evidence.label}-${evidence.reference_id ?? 'none'}`}>
                          {evidence.label}{evidence.value ? `: ${evidence.value}` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          )}
        </Section>

        <Section title="Engajamento">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 p-4 dark:bg-[#041329]">
              <p className="text-xs font-black uppercase text-slate-500">Última atividade</p>
              <p className="mt-2 font-black text-slate-950 dark:text-white">
                {formatDate(dossier.engagement.last_activity_at)}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4 dark:bg-[#041329]">
              <p className="text-xs font-black uppercase text-slate-500">Aulas concluídas</p>
              <p className="mt-2 font-black text-slate-950 dark:text-white">
                {dossier.engagement.completed_lessons_count}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4 dark:bg-[#041329]">
              <p className="text-xs font-black uppercase text-slate-500">Pendências</p>
              <p className="mt-2 font-black text-slate-950 dark:text-white">
                {dossier.engagement.pending_doubts_count + dossier.engagement.open_interventions_count}
              </p>
            </div>
          </div>
        </Section>

        <Section title="Trilhas">
          {dossier.tracks.length === 0 ? (
            <EmptySection text="Nenhuma trilha retornada para este profissional." />
          ) : (
            <div className="space-y-3">
              {dossier.tracks.map((track) => (
                <div key={track.track.id} className="rounded-xl bg-slate-50 p-4 dark:bg-[#041329]">
                  <p className="font-black text-slate-950 dark:text-white">{track.track.name}</p>
                  <p className="mt-1 text-xs font-semibold text-slate-500">
                    Conclusão {formatPercent(track.completion_rate)} · pré {track.pre_test_avg ?? 'sem dados'} · pós {track.post_test_avg ?? 'sem dados'} · {track.delayed_lessons_count} atrasos
                  </p>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="Dúvidas">
          {dossier.doubts.length === 0 ? (
            <EmptySection text="Nenhuma dúvida retornada." />
          ) : (
            <div className="space-y-3">
              {dossier.doubts.map((doubt) => (
                <div key={doubt.id} className="rounded-xl bg-slate-50 p-4 dark:bg-[#041329]">
                  <p className="font-black text-slate-950 dark:text-white">{doubt.track.name}</p>
                  <p className="mt-1 text-xs font-semibold text-slate-500">
                    {doubt.status === 'pending' ? 'Pendente' : 'Respondida'} ·{' '}
                    {formatCriticality(doubt.criticality)} · {formatDate(doubt.created_at)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="Intervenções">
          {dossier.interventions.length === 0 ? (
            <EmptySection text="Nenhuma intervenção vinculada." />
          ) : (
            <div className="space-y-3">
              {dossier.interventions.map((intervention) => (
                <div key={intervention.id} className="rounded-xl bg-slate-50 p-4 dark:bg-[#041329]">
                  <p className="font-black text-slate-950 dark:text-white">{intervention.title}</p>
                  <p className="mt-1 text-xs font-semibold text-slate-500">
                    {intervention.status} · {formatDate(intervention.due_date)}{intervention.is_overdue ? ' · atrasada' : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="Sinais de escala">
          {dossier.schedule_signals.length === 0 ? (
            <EmptySection text="Nenhum sinal de escala retornado." />
          ) : (
            <div className="space-y-3">
              {dossier.schedule_signals.map((signal) => (
                <div key={signal.required_track?.id ?? 'schedule'} className="rounded-xl bg-slate-50 p-4 dark:bg-[#041329]">
                  <div className="flex items-center gap-2 font-black text-slate-950 dark:text-white">
                    <CalendarDays size={16} />
                    {signal.required_track?.name ?? 'Escala sem trilha associada'}
                  </div>
                  <p className="mt-1 text-xs font-semibold text-slate-500">
                    {signal.slots_count} plantões · {signal.exposed_doctors_count} exposições · {signal.uncertified_doctors_count} sem certificação
                  </p>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </>
  );
}

export default function DoctorDossierPage() {
  const params = useParams<{ doctorId: string }>();
  const doctorId = params.doctorId;
  const { user } = useAuth();
  const { dossier, isLoading, isError, refresh } = useDoctorDossier(doctorId);
  const [draft, setDraft] = useState<InterventionCreate | null>(null);

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl space-y-5 pb-20">
        {isLoading && (
          <div className="flex min-h-[320px] items-center justify-center rounded-2xl bg-white dark:bg-[#0d1c32]">
            <Loader2 className="animate-spin text-slate-400" />
          </div>
        )}

        {!isLoading && isError && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
            <div className="flex items-start gap-3">
              <AlertTriangle size={18} />
              <div>
                <p className="font-black">Não foi possível carregar o dossiê individual.</p>
                <button type="button" onClick={() => refresh()} className="mt-3 text-xs font-black uppercase tracking-widest underline">
                  Tentar novamente
                </button>
              </div>
            </div>
          </div>
        )}

        {!isLoading && !isError && dossier && (
          <DoctorDossierContent
            dossier={dossier}
            hospitalName={user?.hospital_name ?? 'Hospital'}
            onCreate={setDraft}
          />
        )}

        {!isLoading && !isError && !dossier && (
          <EmptySection text="Dossiê individual não encontrado." />
        )}
      </div>

      <InterventionDrawer
        isOpen={Boolean(draft)}
        title="Intervenção individual"
        draft={draft}
        onClose={() => setDraft(null)}
      />
    </DashboardLayout>
  );
}
