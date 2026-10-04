'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { DashboardLayout } from '@/components/DashboardLayout';
import { ApiError, mandatoryCampaignsApi, teamsApi, userApi } from '@/lib/api';
import { useMandatoryCampaign } from '@/lib/hooks/useManagerData';
import type {
  CampaignOverrideAction,
  MandatoryCampaign,
  MandatoryCampaignAssignmentSummary,
  MandatoryCampaignDoctorOverride,
  HospitalSector,
  HospitalTeamListItem,
  MandatoryCampaignListItem,
  User,
} from '@/types';
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock3,
  History,
  Loader2,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Target,
  Users,
} from 'lucide-react';

type CampaignAction = 'scope' | 'due-date' | 'activate' | 'archive' | null;
type ConfirmationAction = 'activate' | 'archive' | null;

interface ArchiveReceipt {
  before: MandatoryCampaignAssignmentSummary;
  after: MandatoryCampaignAssignmentSummary;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message || fallback;
  return error instanceof Error ? error.message : fallback;
}

function toDateInput(value?: string | null): string {
  return value ? value.slice(0, 10) : '';
}

function getTodayInput(): string {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${today.getFullYear()}-${month}-${day}`;
}

function statusLabel(status: MandatoryCampaign['status']): string {
  return status === 'active' ? 'Ativa' : status === 'draft' ? 'Rascunho' : 'Arquivada';
}

function formatDate(value?: string | null): string {
  if (!value) return 'Não definida';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(
    new Date(`${value.slice(0, 10)}T12:00:00`)
  );
}

function formatDateTime(value?: string | null): string {
  if (!value) return 'Não informado';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value)
  );
}

function SummaryNumbers({ summary }: { summary: MandatoryCampaignAssignmentSummary }) {
  return (
    <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
      {[
        ['Atuais', summary.currentCount],
        ['Concluídas', summary.completedCount],
        ['Pendentes', summary.pendingCount],
        ['Encerradas', summary.exitedCount],
      ].map(([label, count]) => (
        <div key={label} className="border border-white/10 bg-[#041329] px-3 py-3">
          <p className="text-lg font-black text-white">{count}</p>
          <p className="mt-1 text-[9px] font-black uppercase tracking-widest text-[#D6E3FF]/45">{label}</p>
        </div>
      ))}
    </div>
  );
}

function CampaignSummarySkeleton() {
  return (
    <section aria-label="Carregando resumo da campanha" aria-busy="true" className="grid gap-px border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-5">
      {[1, 2, 3, 4].map((item) => (
        <div key={item} className={`animate-pulse bg-[#0D1C32] p-5 ${item === 1 ? 'lg:col-span-2' : ''}`}>
          <div className="h-2 w-20 bg-white/10" />
          <div className="mt-3 h-5 w-3/4 bg-white/10" />
          <div className="mt-2 h-3 w-1/2 bg-white/5" />
        </div>
      ))}
    </section>
  );
}

function CampaignFormSkeleton() {
  return (
    <div aria-label="Carregando formulário da campanha" aria-busy="true" className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-6">
        {[1, 2, 3].map((item) => (
          <div key={item} className="animate-pulse border border-white/10 bg-[#0D1C32] p-6">
            <div className="h-4 w-40 bg-white/10" />
            <div className="mt-6 h-10 w-full bg-white/5" />
            <div className="mt-3 h-10 w-full bg-white/5" />
          </div>
        ))}
      </div>
      <div className="space-y-6">
        <div className="animate-pulse border border-white/10 bg-[#0D1C32] p-6">
          <div className="h-4 w-36 bg-white/10" />
          <div className="mt-6 h-11 w-full bg-white/5" />
          <div className="mt-4 h-10 w-full bg-white/5" />
        </div>
        <div className="animate-pulse border border-white/10 bg-[#0D1C32] p-6">
          <div className="h-4 w-44 bg-white/10" />
          <div className="mt-6 h-24 w-full bg-white/5" />
        </div>
      </div>
    </div>
  );
}

function CampaignConfirmationDialog({
  action,
  campaign,
  error,
  isSubmitting,
  onCancel,
  onConfirm,
}: {
  action: ConfirmationAction;
  campaign: MandatoryCampaign;
  error: string | null;
  isSubmitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isArchive = action === 'archive';
  const title = isArchive ? 'Arquivar campanha?' : 'Ativar campanha?';
  const description = isArchive
    ? 'O arquivamento é terminal para esta campanha. As atribuições atuais serão encerradas e a versão arquivada ficará somente no histórico.'
    : 'A ativação materializa as atribuições para o escopo selecionado. O prazo original ficará preservado.';

  return (
    <Dialog.Root open={Boolean(action)} onOpenChange={(open) => !open && !isSubmitting && onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[#041329]/80 backdrop-blur-sm" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto border border-white/10 bg-[#0D1C32] p-6 text-white shadow-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E9C349] sm:p-8"
        >
          <Dialog.Title className="text-lg font-black uppercase tracking-tight text-white">{title}</Dialog.Title>
          <Dialog.Description className="mt-3 text-sm leading-relaxed text-[#D6E3FF]/65">
            {description}
          </Dialog.Description>
          {error && (
            <div id="campaign-confirmation-error" role="alert" aria-live="assertive" className="mt-4 border-l-2 border-[#C41E3A] bg-[#C41E3A]/10 p-3 text-xs font-bold text-white">
              {error}
            </div>
          )}

          <div className="mt-6 space-y-4 border border-white/10 bg-[#041329] p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/45">Campanha</span>
              <span className="text-xs font-black text-white">{campaign.trackTitle}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/45">Prazo vigente</span>
              <span className="text-xs font-black text-[#E9C349]">{formatDate(campaign.currentDueDate)}</span>
            </div>
            <SummaryNumbers summary={campaign.assignmentSummary} />
          </div>

          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Dialog.Close asChild>
              <button
                type="button"
                onClick={onCancel}
                disabled={isSubmitting}
                className="inline-flex items-center justify-center gap-2 border border-white/15 px-5 py-3 text-[10px] font-black uppercase tracking-widest text-white transition hover:border-white/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E9C349] disabled:opacity-50"
              >
                <ArrowLeft size={14} /> Cancelar
              </button>
            </Dialog.Close>
            <button
              type="button"
              onClick={onConfirm}
              disabled={isSubmitting}
              aria-describedby={error ? 'campaign-confirmation-error' : undefined}
              className={`inline-flex items-center justify-center gap-2 px-5 py-3 text-[10px] font-black uppercase tracking-widest transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E9C349] disabled:cursor-wait disabled:opacity-50 ${isArchive ? 'bg-[#C41E3A] text-white hover:bg-[#D93652]' : 'bg-[#E9C349] text-[#041329] hover:bg-[#F0D47A]'}`}
            >
              {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : isArchive ? <History size={14} /> : <ShieldCheck size={14} />}
              {isArchive ? 'Confirmar arquivamento' : 'Confirmar ativação'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SelectionSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="relative block">
      <Search size={14} className="pointer-events-none absolute left-3 top-3.5 text-[#D6E3FF]/35" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full border border-white/10 bg-[#041329] py-3 pl-9 pr-3 text-xs text-white outline-none placeholder:text-[#D6E3FF]/25 focus:border-[#E9C349]/60"
      />
    </label>
  );
}

function EmptySelection({ children }: { children: React.ReactNode }) {
  return <p className="border border-dashed border-white/10 p-4 text-xs text-[#D6E3FF]/45">{children}</p>;
}

function ScopeSection({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="border border-white/10 bg-[#0D1C32] p-5 sm:p-6">
      <div className="mb-5 flex items-center gap-3">
        <span className="text-[#E9C349]">{icon}</span>
        <h2 className="text-xs font-black uppercase tracking-[0.22em] text-white">{title}</h2>
      </div>
      {children}
    </section>
  );
}

export default function CampaignEditorPage() {
  const params = useParams<{ trackId: string }>();
  const trackId = params.trackId;
  const { campaign, isLoading: campaignLoading, isError: campaignError, refresh } =
    useMandatoryCampaign(trackId);
  const [teams, setTeams] = useState<HospitalTeamListItem[]>([]);
  const [sectors, setSectors] = useState<HospitalSector[]>([]);
  const [doctors, setDoctors] = useState<User[]>([]);
  const [archivedCampaigns, setArchivedCampaigns] = useState<MandatoryCampaignListItem[]>([]);
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  const [selectedSectorIds, setSelectedSectorIds] = useState<string[]>([]);
  const [doctorOverrides, setDoctorOverrides] = useState<MandatoryCampaignDoctorOverride[]>([]);
  const [dueDate, setDueDate] = useState('');
  const [teamSearch, setTeamSearch] = useState('');
  const [sectorSearch, setSectorSearch] = useState('');
  const [doctorSearch, setDoctorSearch] = useState('');
  const [action, setAction] = useState<CampaignAction>(null);
  const [confirmationAction, setConfirmationAction] = useState<ConfirmationAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [resourceError, setResourceError] = useState<string | null>(null);
  const [resourceLoading, setResourceLoading] = useState(true);
  const [resourceRetryToken, setResourceRetryToken] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [archiveReceipt, setArchiveReceipt] = useState<ArchiveReceipt | null>(null);
  const campaignId = campaign?.id;
  const campaignUpdatedAt = campaign?.updatedAt;
  const campaignTeamIdsKey = campaign?.teamScopes.map((scope) => scope.teamId).join('|') ?? '';
  const campaignSectorIdsKey = campaign?.sectorScopes.map((scope) => scope.sectorId).join('|') ?? '';
  const campaignOverridesKey =
    campaign?.doctorOverrides.map((override) => `${override.doctorId}:${override.action}`).join('|') ?? '';
  const campaignDueDate = toDateInput(campaign?.currentDueDate ?? campaign?.originalDueDate);

  useEffect(() => {
    let cancelled = false;
    setResourceLoading(true);
    setResourceError(null);
    Promise.all([
      teamsApi.listTeams({ isActive: true }),
      teamsApi.listSectors(),
      userApi.getAll(),
    ])
      .then(([teamData, sectorData, userData]) => {
        if (cancelled) return;
        setTeams(teamData.filter((team) => team.isActive));
        setSectors(sectorData.filter((sector) => sector.isActive));
        setDoctors(userData.filter((user) => user.role === 'doctor' && !user.deleted_at));
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setResourceError(getErrorMessage(loadError, 'Não foi possível carregar os elegíveis.'));
      })
      .finally(() => {
        if (!cancelled) setResourceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resourceRetryToken]);

  useEffect(() => {
    let cancelled = false;
    mandatoryCampaignsApi
      .list({ trackId, status: 'archived', limit: 50 })
      .then((response) => {
        if (!cancelled) setArchivedCampaigns(response.items.filter((item) => item.status === 'archived'));
      })
      .catch(() => {
        if (!cancelled) setArchivedCampaigns([]);
      });
    return () => {
      cancelled = true;
    };
  }, [trackId, campaignUpdatedAt]);

  useEffect(() => {
    if (!campaignId) return;
    setSelectedTeamIds(campaignTeamIdsKey ? campaignTeamIdsKey.split('|') : []);
    setSelectedSectorIds(campaignSectorIdsKey ? campaignSectorIdsKey.split('|') : []);
    setDoctorOverrides(
      campaignOverridesKey
        ? campaignOverridesKey.split('|').map((override) => {
            const [doctorId, action] = override.split(':');
            return { doctorId, action: action as CampaignOverrideAction };
          })
        : []
    );
    setDueDate(campaignDueDate);
  }, [campaignId, campaignTeamIdsKey, campaignSectorIdsKey, campaignOverridesKey, campaignDueDate]);

  const filteredTeams = useMemo(() => {
    const query = teamSearch.trim().toLocaleLowerCase();
    return teams.filter((team) => team.name.toLocaleLowerCase().includes(query));
  }, [teamSearch, teams]);

  const filteredSectors = useMemo(() => {
    const query = sectorSearch.trim().toLocaleLowerCase();
    return sectors.filter((sector) => sector.name.toLocaleLowerCase().includes(query));
  }, [sectorSearch, sectors]);

  const filteredDoctors = useMemo(() => {
    const query = doctorSearch.trim().toLocaleLowerCase();
    return doctors.filter((doctor) => {
      const name = doctor.full_name.toLocaleLowerCase();
      const email = (doctor.email ?? '').toLocaleLowerCase();
      return name.includes(query) || email.includes(query);
    });
  }, [doctorSearch, doctors]);

  const hasPositiveScope =
    selectedTeamIds.length > 0 ||
    selectedSectorIds.length > 0 ||
    doctorOverrides.some((override) => override.action === 'include');
  const isDraft = campaign?.status === 'draft';
  const isActive = campaign?.status === 'active';
  const canEditScope = isDraft || isActive;

  function toggleId(currentIds: string[], id: string): string[] {
    return currentIds.includes(id) ? currentIds.filter((currentId) => currentId !== id) : [...currentIds, id];
  }

  function toggleDoctor(doctorId: string) {
    setDoctorOverrides((current) => {
      const existing = current.find((override) => override.doctorId === doctorId);
      if (existing) return current.filter((override) => override.doctorId !== doctorId);
      return [...current, { doctorId, action: 'include' }];
    });
  }

  function updateDoctorAction(doctorId: string, nextAction: CampaignOverrideAction) {
    setDoctorOverrides((current) =>
      current.map((override) =>
        override.doctorId === doctorId ? { ...override, action: nextAction } : override
      )
    );
  }

  function validateDueDate(): boolean {
    if (!dueDate) {
      setError('Defina uma data de vencimento antes de continuar.');
      return false;
    }
    if (dueDate < getTodayInput()) {
      setError('A data de vencimento não pode ser anterior ao dia corrente.');
      return false;
    }
    return true;
  }

  async function saveScope() {
    if (!campaign || !canEditScope) return;
    setAction('scope');
    setError(null);
    setNotice(null);
    try {
      await mandatoryCampaignsApi.replaceScope(campaign.id, {
        teamIds: selectedTeamIds,
        sectorIds: selectedSectorIds,
        doctorOverrides,
      });
      await refresh();
      setNotice('Escopo substituído com sucesso.');
    } catch (saveError: unknown) {
      setError(getErrorMessage(saveError, 'Não foi possível salvar o escopo.'));
    } finally {
      setAction(null);
    }
  }

  async function saveDueDate() {
    if (!campaign || (!isDraft && !isActive) || !validateDueDate()) return;
    setAction('due-date');
    setError(null);
    setNotice(null);
    try {
      const updated = await mandatoryCampaignsApi.updateDueDate(campaign.id, { currentDueDate: dueDate });
      setDueDate(toDateInput(updated.currentDueDate));
      await refresh();
      setNotice(`Prazo vigente confirmado: ${formatDate(updated.currentDueDate)}.`);
    } catch (saveError: unknown) {
      setError(getErrorMessage(saveError, 'Não foi possível atualizar o prazo.'));
    } finally {
      setAction(null);
    }
  }

  function requestActivation() {
    if (!campaign || !isDraft || !validateDueDate()) return;
    if (!hasPositiveScope) {
      setError('Selecione ao menos uma equipe, setor ou inclusão individual para ativar.');
      return;
    }
    setError(null);
    setNotice(null);
    setConfirmationAction('activate');
  }

  async function activateCampaign() {
    if (!campaign || !isDraft || confirmationAction !== 'activate') return;
    setAction('activate');
    setError(null);
    setNotice(null);
    try {
      await mandatoryCampaignsApi.replaceScope(campaign.id, {
        teamIds: selectedTeamIds,
        sectorIds: selectedSectorIds,
        doctorOverrides,
      });
      const activated = await mandatoryCampaignsApi.activate(campaign.id, { currentDueDate: dueDate });
      setDueDate(toDateInput(activated.currentDueDate));
      await refresh();
      setNotice(`Campanha ativada com prazo vigente em ${formatDate(activated.currentDueDate)}.`);
      setConfirmationAction(null);
    } catch (activateError: unknown) {
      setError(getErrorMessage(activateError, 'Não foi possível ativar a campanha.'));
    } finally {
      setAction(null);
    }
  }

  function requestArchive() {
    if (!campaign || (!isDraft && !isActive)) return;
    setError(null);
    setNotice(null);
    setConfirmationAction('archive');
  }

  async function archiveCampaign() {
    if (!campaign || (!isDraft && !isActive) || confirmationAction !== 'archive') return;
    const before = campaign.assignmentSummary;
    setAction('archive');
    setError(null);
    setNotice(null);
    try {
      const archived = await mandatoryCampaignsApi.archive(campaign.id);
      await refresh();
      setArchiveReceipt({ before, after: archived.assignmentSummary ?? before });
      setNotice('Campanha arquivada. A versão arquivada ficou disponível no histórico.');
      setConfirmationAction(null);
    } catch (archiveError: unknown) {
      setError(getErrorMessage(archiveError, 'Não foi possível arquivar a campanha.'));
    } finally {
      setAction(null);
    }
  }

  const pageError = campaignError ? getErrorMessage(campaignError, 'Não foi possível carregar a campanha.') : null;

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl space-y-6 pb-20">
        <header className="flex flex-col gap-5 border-b border-white/10 pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Link
              href="/manager/tracks"
              className="mb-5 inline-flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/45 hover:text-white"
            >
              <ArrowLeft size={14} /> Voltar ao catálogo
            </Link>
            <div className="mb-3 flex items-center gap-3">
              <div className="h-5 w-1.5 bg-[#E9C349]" />
              <span className="text-[10px] font-black uppercase tracking-[0.35em] text-[#D6E3FF]/55">
                Catálogo de campanhas
              </span>
            </div>
            <h1 className="text-3xl font-black uppercase tracking-tight text-white sm:text-5xl">
              Editor de <span className="text-[#E9C349]">campanha</span>
            </h1>
            <p className="mt-2 text-sm font-semibold text-[#D6E3FF]/50">
              Configure prazo, abrangência e exceções da trilha sem alterar seu cadastro de conteúdo.
            </p>
          </div>
          {campaign && (
            <div className={`inline-flex items-center gap-2 self-start border px-4 py-3 text-[10px] font-black uppercase tracking-widest sm:self-auto ${isActive ? 'border-[#00F5FF]/40 text-[#00F5FF]' : campaign.status === 'archived' ? 'border-[#D6E3FF]/30 text-[#D6E3FF]/65' : 'border-[#E9C349]/40 text-[#E9C349]'}`}>
              <span className="h-2 w-2 rounded-full bg-current" />
              {statusLabel(campaign.status)}
            </div>
          )}
        </header>

        {(error || notice || pageError || resourceError) && (
          <div className="grid gap-2">
            {(error || pageError || resourceError) && (
              <div role="alert" aria-live="assertive" className="flex flex-col gap-3 border-l-2 border-[#C41E3A] bg-[#C41E3A]/10 p-4 sm:flex-row sm:items-center">
                <AlertCircle size={17} className="shrink-0 text-[#C41E3A]" />
                <span id="campaign-error" className="text-xs font-bold text-white">{error || pageError || resourceError}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (resourceError) {
                      setResourceRetryToken((current) => current + 1);
                      return;
                    }
                    void refresh();
                  }}
                  className="inline-flex items-center justify-center gap-2 border border-white/10 px-3 py-2 text-[9px] font-black uppercase tracking-widest text-white hover:border-white/30 sm:ml-auto"
                >
                  <RefreshCw size={12} className={resourceLoading || campaignLoading ? 'animate-spin' : ''} /> Tentar novamente
                </button>
              </div>
            )}
            {notice && (
              <div role="status" aria-live="polite" className="flex items-center gap-3 border-l-2 border-[#00F5FF] bg-[#00F5FF]/10 p-4 text-xs font-bold text-white">
                <CheckCircle2 size={17} className="text-[#00F5FF]" /> {notice}
              </div>
            )}
            {archiveReceipt && (
              <div className="border-l-2 border-[#00F5FF] bg-[#00F5FF]/5 p-4">
                <p className="mb-3 text-[10px] font-black uppercase tracking-widest text-[#00F5FF]">Resumo do arquivamento</p>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <p className="mb-2 text-[9px] font-black uppercase tracking-widest text-[#D6E3FF]/45">Antes</p>
                    <SummaryNumbers summary={archiveReceipt.before} />
                  </div>
                  <div>
                    <p className="mb-2 text-[9px] font-black uppercase tracking-widest text-[#D6E3FF]/45">Depois</p>
                    <SummaryNumbers summary={archiveReceipt.after} />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {campaignLoading ? (
          <div className="space-y-6">
            <CampaignSummarySkeleton />
            <CampaignFormSkeleton />
          </div>
        ) : campaign ? (
          <>
            <section className="grid gap-px border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-5">
              <div className="bg-[#0D1C32] p-5 lg:col-span-2">
                <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#D6E3FF]/40">Trilha</p>
                <p className="mt-2 text-lg font-black uppercase text-white">{campaign.trackTitle}</p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-[#D6E3FF]/35">Campanha {campaign.id.slice(-8)}</p>
              </div>
              <div className="bg-[#0D1C32] p-5">
                <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#D6E3FF]/40">Prazo vigente</p>
                <p className="mt-2 text-sm font-black text-[#E9C349]">{formatDate(campaign.currentDueDate)}</p>
              </div>
              <div className="bg-[#0D1C32] p-5">
                <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#D6E3FF]/40">Prazo original</p>
                <p className="mt-2 text-sm font-black text-white">{formatDate(campaign.originalDueDate)}</p>
              </div>
              <div className="bg-[#0D1C32] p-5">
                <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#D6E3FF]/40">Ativada em</p>
                <p className="mt-2 text-sm font-black text-white">{formatDateTime(campaign.activatedAt)}</p>
                <p className="text-[10px] font-bold uppercase text-[#D6E3FF]/35">{campaign.assignmentSummary.currentCount} atribuições atuais</p>
              </div>
            </section>

            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="space-y-6">
                <ScopeSection title="Equipes elegíveis" icon={<Users size={17} />}>
                  {resourceLoading ? (
                    <p className="text-xs text-[#D6E3FF]/50">Carregando equipes...</p>
                  ) : teams.length === 0 ? (
                    <EmptySelection>Não há equipes elegíveis. Nenhuma equipe será atribuída por padrão.</EmptySelection>
                  ) : (
                    <div className="space-y-4">
                      <SelectionSearch value={teamSearch} onChange={setTeamSearch} placeholder="Pesquisar equipe" />
                      <div className="grid gap-2 sm:grid-cols-2">
                        {filteredTeams.length === 0 ? (
                          <EmptySelection>Nenhuma equipe corresponde à pesquisa.</EmptySelection>
                        ) : (
                          filteredTeams.map((team) => {
                            const checked = selectedTeamIds.includes(team.id);
                            return (
                              <label key={team.id} className={`flex cursor-pointer items-center gap-3 border p-3 transition ${checked ? 'border-[#E9C349]/60 bg-[#E9C349]/10' : 'border-white/10 bg-[#041329] hover:border-white/25'}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!canEditScope}
                                  onChange={() => setSelectedTeamIds((current) => toggleId(current, team.id))}
                                  className="sr-only"
                                />
                                <span className={`flex h-5 w-5 shrink-0 items-center justify-center border ${checked ? 'border-[#E9C349] bg-[#E9C349] text-[#041329]' : 'border-white/25 text-transparent'}`}>
                                  <Check size={13} strokeWidth={3} />
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate text-xs font-black uppercase text-white">{team.name}</span>
                                  <span className="text-[10px] text-[#D6E3FF]/40">{team.activeDoctorsCount} médicos ativos</span>
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </ScopeSection>

                <ScopeSection title="Setores elegíveis" icon={<Target size={17} />}>
                  {resourceLoading ? (
                    <p className="text-xs text-[#D6E3FF]/50">Carregando setores...</p>
                  ) : sectors.length === 0 ? (
                    <EmptySelection>Não há setores elegíveis. Nenhum setor será atribuído por padrão.</EmptySelection>
                  ) : (
                    <div className="space-y-4">
                      <SelectionSearch value={sectorSearch} onChange={setSectorSearch} placeholder="Pesquisar setor" />
                      <div className="grid gap-2 sm:grid-cols-2">
                        {filteredSectors.length === 0 ? (
                          <EmptySelection>Nenhum setor corresponde à pesquisa.</EmptySelection>
                        ) : (
                          filteredSectors.map((sector) => {
                            const checked = selectedSectorIds.includes(sector.id);
                            return (
                              <label key={sector.id} className={`flex cursor-pointer items-center gap-3 border p-3 transition ${checked ? 'border-[#E9C349]/60 bg-[#E9C349]/10' : 'border-white/10 bg-[#041329] hover:border-white/25'}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!canEditScope}
                                  onChange={() => setSelectedSectorIds((current) => toggleId(current, sector.id))}
                                  className="sr-only"
                                />
                                <span className={`flex h-5 w-5 shrink-0 items-center justify-center border ${checked ? 'border-[#E9C349] bg-[#E9C349] text-[#041329]' : 'border-white/25 text-transparent'}`}>
                                  <Check size={13} strokeWidth={3} />
                                </span>
                                <span className="truncate text-xs font-black uppercase text-white">{sector.name}</span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </ScopeSection>

                <ScopeSection title="Overrides individuais" icon={<ShieldCheck size={17} />}>
                  {resourceLoading ? (
                    <p className="text-xs text-[#D6E3FF]/50">Carregando médicos...</p>
                  ) : doctors.length === 0 ? (
                    <EmptySelection>Não há médicos elegíveis para override. Nenhum médico será atribuído por padrão.</EmptySelection>
                  ) : (
                    <div className="space-y-4">
                      <SelectionSearch value={doctorSearch} onChange={setDoctorSearch} placeholder="Pesquisar por nome ou e-mail" />
                      <div className="space-y-2">
                        {filteredDoctors.length === 0 ? (
                          <EmptySelection>Nenhum médico corresponde à pesquisa.</EmptySelection>
                        ) : (
                          filteredDoctors.map((doctor) => {
                            const override = doctorOverrides.find((item) => item.doctorId === doctor.id);
                            return (
                              <div key={doctor.id} className={`flex flex-col gap-3 border p-3 sm:flex-row sm:items-center sm:justify-between ${override ? 'border-[#00F5FF]/50 bg-[#00F5FF]/5' : 'border-white/10 bg-[#041329]'}`}>
                                <label className="flex min-w-0 cursor-pointer items-center gap-3">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(override)}
                                    disabled={!canEditScope}
                                    onChange={() => toggleDoctor(doctor.id)}
                                    className="sr-only"
                                  />
                                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center border ${override ? 'border-[#00F5FF] bg-[#00F5FF] text-[#041329]' : 'border-white/25 text-transparent'}`}>
                                    <Check size={13} strokeWidth={3} />
                                  </span>
                                  <span className="min-w-0">
                                    <span className="block truncate text-xs font-black uppercase text-white">{doctor.full_name}</span>
                                    <span className="block truncate text-[10px] text-[#D6E3FF]/40">{doctor.email ?? 'E-mail não informado'}</span>
                                  </span>
                                </label>
                                {override && (
                                  <select
                                    value={override.action}
                                    disabled={!canEditScope}
                                    onChange={(event) => updateDoctorAction(doctor.id, event.target.value as CampaignOverrideAction)}
                                    className="border border-white/10 bg-[#0D1C32] px-3 py-2 text-[10px] font-black uppercase tracking-widest text-white outline-none focus:border-[#00F5FF]/60"
                                  >
                                    <option value="include">Incluir</option>
                                    <option value="exclude">Excluir</option>
                                  </select>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </ScopeSection>

                {isActive && (
                  <div className="flex items-start gap-3 border border-[#00F5FF]/25 bg-[#00F5FF]/5 p-4 text-xs text-[#D6E3FF]/70">
                    <ShieldCheck size={17} className="mt-0.5 shrink-0 text-[#00F5FF]" />
                    <span>Os ajustes de equipes, setores e exceções são aplicados imediatamente e as atribuições são reconciliadas.</span>
                  </div>
                )}
                <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
                  {canEditScope && (
                    <button type="button" onClick={() => void saveScope()} disabled={action !== null} className="inline-flex items-center justify-center gap-2 border border-[#E9C349]/50 px-5 py-3 text-[10px] font-black uppercase tracking-widest text-[#E9C349] hover:bg-[#E9C349]/10 disabled:opacity-50">
                      {action === 'scope' ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                      {isActive ? 'Salvar ajustes de público' : 'Salvar público'}
                    </button>
                  )}
                  {isDraft && (
                    <button type="button" onClick={requestActivation} disabled={action !== null} aria-describedby={error ? 'campaign-error' : undefined} className="inline-flex items-center justify-center gap-2 bg-[#E9C349] px-5 py-3 text-[10px] font-black uppercase tracking-widest text-[#041329] hover:bg-[#F0D47A] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E9C349] disabled:cursor-not-allowed disabled:opacity-40">
                      {action === 'activate' ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                      Ativar campanha
                    </button>
                  )}
                </div>
              </div>

              <aside className="space-y-6">
                <ScopeSection title="Prazo da campanha" icon={<CalendarClock size={17} />}>
                  <div className="space-y-4">
                    <label className="block">
                      <span className="mb-2 block text-[9px] font-black uppercase tracking-widest text-[#D6E3FF]/45">Data vigente</span>
                      <input
                        type="date"
                        value={dueDate}
                        min={getTodayInput()}
                        disabled={action !== null || (!isDraft && !isActive)}
                        onChange={(event) => setDueDate(event.target.value)}
                        onClick={(event) => {
                          const input = event.currentTarget;
                          if (typeof input.showPicker === 'function') {
                            try {
                              input.showPicker();
                            } catch {
                              // showPicker exige gesto do usuário; clique já cobre, fallback silencioso
                            }
                          }
                        }}
                        className="w-full cursor-pointer border border-white/10 bg-[#041329] px-3 py-3 text-sm font-bold text-white outline-none focus:border-[#E9C349]/60 disabled:opacity-50 [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-70 [&::-webkit-calendar-picker-indicator]:invert"
                      />
                    </label>
                    <p className="text-xs leading-relaxed text-[#D6E3FF]/45">A data original é preservada após a ativação. O prazo vigente pode ser ajustado enquanto a campanha estiver ativa.</p>
                    <button type="button" onClick={() => void saveDueDate()} disabled={action !== null || (!isDraft && !isActive)} className="inline-flex w-full items-center justify-center gap-2 border border-white/15 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-white hover:border-[#E9C349]/60 disabled:opacity-40">
                      {action === 'due-date' ? <Loader2 size={14} className="animate-spin" /> : <Clock3 size={14} />}
                      Definir prazo
                    </button>
                  </div>
                </ScopeSection>

                <ScopeSection title="Resumo de atribuições" icon={<CheckCircle2 size={17} />}>
                  <div className="space-y-3">
                    {[
                      ['Atuais', campaign.assignmentSummary.currentCount],
                      ['Concluídas', campaign.assignmentSummary.completedCount],
                      ['Pendentes', campaign.assignmentSummary.pendingCount],
                      ['Encerradas', campaign.assignmentSummary.exitedCount],
                    ].map(([label, count]) => (
                      <div key={label} className="flex items-center justify-between border-b border-white/10 pb-3 last:border-0 last:pb-0">
                        <span className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/50">{label}</span>
                        <span className="text-lg font-black text-white">{count}</span>
                      </div>
                    ))}
                  </div>
                </ScopeSection>

                {(isDraft || isActive) && (
                  <button type="button" onClick={requestArchive} disabled={action !== null} className="inline-flex w-full items-center justify-center gap-2 border border-[#C41E3A]/50 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-[#F06B82] hover:bg-[#C41E3A]/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C41E3A] disabled:opacity-50">
                    {action === 'archive' ? <Loader2 size={14} className="animate-spin" /> : <History size={14} />}
                    Arquivar campanha
                  </button>
                )}
              </aside>
            </div>

            <section className="border border-white/10 bg-[#0D1C32] p-5 sm:p-6">
              <div className="mb-5 flex items-center gap-3">
                <History size={17} className="text-[#E9C349]" />
                <div>
                  <h2 className="text-xs font-black uppercase tracking-[0.22em] text-white">Histórico arquivado</h2>
                  <p className="mt-1 text-[10px] text-[#D6E3FF]/40">Campanhas arquivadas são somente leitura.</p>
                </div>
              </div>
              {archivedCampaigns.length === 0 ? (
                <p className="text-xs text-[#D6E3FF]/45">Ainda não há versões arquivadas desta trilha.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {archivedCampaigns.map((archived) => (
                    <div key={archived.id} className="border border-white/10 bg-[#041329] p-4">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/60">Arquivada</span>
                        <span className="text-[10px] font-bold text-[#D6E3FF]/35">{archived.id.slice(-8)}</span>
                      </div>
                      <p className="mt-3 text-xs font-bold text-white">Prazo original: {formatDate(archived.originalDueDate)}</p>
                      <p className="mt-1 text-[10px] text-[#D6E3FF]/40">Arquivada em {formatDate(archived.archivedAt)}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : (
          <div className="border border-white/10 bg-[#0D1C32] p-8 text-center text-sm text-[#D6E3FF]/60">
            Não foi possível resolver uma campanha para esta trilha.
          </div>
        )}
      </div>
      {campaign && confirmationAction && (
        <CampaignConfirmationDialog
          action={confirmationAction}
          campaign={campaign}
          error={error}
          isSubmitting={action === confirmationAction}
          onCancel={() => setConfirmationAction(null)}
          onConfirm={() => void (confirmationAction === 'archive' ? archiveCampaign() : activateCampaign())}
        />
      )}
    </DashboardLayout>
  );
}
