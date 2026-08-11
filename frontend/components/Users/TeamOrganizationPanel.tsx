'use client';

import { FormEvent, useMemo, useState } from 'react';
import { AlertCircle, Building2, CheckCircle2, Loader2, Save, Trash2, Users } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { useSectors, useTeams } from '@/lib/hooks/useManagerData';
import type { HospitalSector, HospitalTeamListItem } from '@/types';

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 409) {
    return error.message === 'Sector name already exists for this hospital'
      ? 'Ja existe um setor com esse nome neste hospital.'
      : error.message;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

export function TeamOrganizationPanel() {
  const { teams = [], isLoading: teamsLoading, updateTeam } = useTeams({ includeInactive: true });
  const {
    sectors,
    isLoading: sectorsLoading,
    isError: sectorsError,
    createSector,
    deleteSector,
  } = useSectors();
  const [sectorName, setSectorName] = useState('');
  const [sectorDescription, setSectorDescription] = useState('');
  const [sectorByTeam, setSectorByTeam] = useState<Record<string, string>>({});
  const [creatingSector, setCreatingSector] = useState(false);
  const [deletingSectorId, setDeletingSectorId] = useState<string | null>(null);
  const [savingTeamId, setSavingTeamId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const loading = teamsLoading || sectorsLoading;
  const displayError = error || (sectorsError ? 'Nao foi possivel carregar os setores.' : '');

  const teamsBySector = useMemo(() => {
    const grouped = new Map<string, HospitalTeamListItem[]>();
    for (const sector of sectors) grouped.set(sector.id, []);
    for (const team of teams) {
      const key = team.sectorId ?? 'unassigned';
      grouped.set(key, [...(grouped.get(key) ?? []), team]);
    }
    return grouped;
  }, [sectors, teams]);

  async function handleCreateSector(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = sectorName.trim();
    if (!name) {
      setError('Informe o nome do setor.');
      return;
    }

    setCreatingSector(true);
    setError('');
    setNotice('');
    try {
      await createSector({ name, description: sectorDescription.trim() || null });
      setSectorName('');
      setSectorDescription('');
      setNotice('Setor criado com sucesso.');
    } catch (createError: unknown) {
      setError(getErrorMessage(createError, 'Nao foi possivel criar o setor.'));
    } finally {
      setCreatingSector(false);
    }
  }

  async function handleSaveOrganization(team: HospitalTeamListItem) {
    const sectorId = sectorByTeam[team.id] ?? team.sectorId ?? '';
    if (!sectorId || sectorId === team.sectorId) return;

    setSavingTeamId(team.id);
    setError('');
    setNotice('');
    try {
      await updateTeam(team.id, { sectorId });
      setNotice(`${team.name} foi movida para o setor selecionado.`);
    } catch (updateError: unknown) {
      setError(getErrorMessage(updateError, 'Nao foi possivel alterar o setor da equipe.'));
    } finally {
      setSavingTeamId(null);
    }
  }

  async function handleDeleteSector(sector: HospitalSector) {
    if (!window.confirm(`Excluir o setor "${sector.name}"?`)) return;

    setDeletingSectorId(sector.id);
    setError('');
    setNotice('');
    try {
      await deleteSector(sector.id);
      setNotice(`${sector.name} foi excluido.`);
    } catch (deleteError: unknown) {
      setError(getErrorMessage(deleteError, 'Nao foi possivel excluir o setor.'));
    } finally {
      setDeletingSectorId(null);
    }
  }

  return (
    <section className="rounded-[2rem] border border-transparent bg-white p-4 dark:border-[#00dce5]/20 dark:bg-[#0d1c32] sm:p-8 lg:p-10">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-2xl font-black tracking-tight text-[#041329] dark:text-white">
            Setores e organizacao
          </h2>
          <p className="mt-1 text-sm font-semibold text-[#76849f] dark:text-[#b9c7e4]">
            Mantenha as equipes distribuidas na estrutura operacional do hospital.
          </p>
        </div>
      </div>

      {(displayError || notice) && (
        <div
          className={`mt-5 flex items-start gap-2 rounded-xl border p-4 text-sm font-semibold ${
            displayError
              ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300'
          }`}
        >
          {displayError ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
          <p>{displayError || notice}</p>
        </div>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
        <form onSubmit={handleCreateSector} className="h-fit rounded-2xl border border-gray-100 bg-[#f7f9fb] p-5 dark:border-[#1a3a4f] dark:bg-[#0a1622]">
          <div className="mb-5 flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#00dce5]/15 text-[#047c83] dark:text-[#00dce5]">
              <Building2 size={20} />
            </div>
            <div>
              <h3 className="font-black text-[#041329] dark:text-white">Novo setor</h3>
              <p className="mt-1 text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4]">
                Tambem pode ser criado junto com uma nova equipe.
              </p>
            </div>
          </div>
          <div className="space-y-3">
            <label className="block text-xs font-black uppercase tracking-wide text-[#76849f]">
              Nome
              <input
                value={sectorName}
                onChange={event => setSectorName(event.target.value)}
                placeholder="Ex.: Terapia Intensiva"
                className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-bold text-[#041329] outline-none focus:border-[#00dce5] focus:ring-2 focus:ring-[#00dce5]/30 dark:border-[#1a3a4f] dark:bg-[#041329] dark:text-white"
              />
            </label>
            <label className="block text-xs font-black uppercase tracking-wide text-[#76849f]">
              Descricao
              <textarea
                value={sectorDescription}
                onChange={event => setSectorDescription(event.target.value)}
                rows={3}
                placeholder="Opcional"
                className="mt-1 w-full resize-none rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-semibold text-[#041329] outline-none focus:border-[#00dce5] focus:ring-2 focus:ring-[#00dce5]/30 dark:border-[#1a3a4f] dark:bg-[#041329] dark:text-white"
              />
            </label>
            <button type="submit" disabled={creatingSector} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#041329] px-4 py-2.5 text-sm font-black text-white transition hover:bg-[#0d1c32] disabled:opacity-60 dark:bg-[#00dce5] dark:text-[#041329]">
              {creatingSector ? <Loader2 size={16} className="animate-spin" /> : <Building2 size={16} />}
              Criar setor
            </button>
          </div>
        </form>

        <div className="rounded-2xl border border-gray-100 p-5 dark:border-[#1a3a4f]">
          <div className="mb-5 flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#041329] text-white dark:bg-[#00dce5] dark:text-[#041329]">
              <Users size={19} />
            </div>
            <div>
              <h3 className="font-black text-[#041329] dark:text-white">Equipes por setor</h3>
              <p className="mt-1 text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4]">
                Mova uma equipe e confirme a nova alocacao individualmente.
              </p>
            </div>
          </div>

          {loading ? (
            <div className="grid gap-3 md:grid-cols-2">
              {[0, 1, 2, 3].map(item => <div key={item} className="h-28 animate-pulse rounded-xl bg-gray-100 dark:bg-[#0a1622]" />)}
            </div>
          ) : sectors.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm font-semibold text-[#76849f] dark:border-[#1a3a4f] dark:text-[#b9c7e4]">
              Crie o primeiro setor para organizar as equipes.
            </p>
          ) : (
            <div className="space-y-5">
              {sectors.map(sector => {
                const sectorTeams = teamsBySector.get(sector.id) ?? [];
                return (
                  <section key={sector.id} className="border-t border-gray-100 pt-5 first:border-t-0 first:pt-0 dark:border-[#1a3a4f]">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="truncate text-sm font-black text-[#041329] dark:text-white">{sector.name}</h4>
                        <p className="mt-1 text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4]">
                          {sectorTeams.length} equipe{sectorTeams.length === 1 ? '' : 's'}
                          {sector.description ? ` - ${sector.description}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSector(sector)}
                        disabled={sectorTeams.length > 0 || deletingSectorId === sector.id}
                        aria-label={`Excluir setor ${sector.name}`}
                        title={sectorTeams.length > 0 ? 'Mova as equipes antes de excluir' : 'Excluir setor'}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-35 dark:text-red-300 dark:hover:bg-red-950/30"
                      >
                        {deletingSectorId === sector.id ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                      </button>
                    </div>
                    {sectorTeams.length === 0 ? (
                      <p className="rounded-xl bg-[#f7f9fb] px-4 py-3 text-xs font-semibold text-[#76849f] dark:bg-[#0a1622] dark:text-[#b9c7e4]">Nenhuma equipe vinculada.</p>
                    ) : (
                      <div className="grid gap-3 lg:grid-cols-2">
                        {sectorTeams.map(team => {
                          const selectedSector = sectorByTeam[team.id] ?? team.sectorId ?? '';
                          return (
                            <article key={team.id} className="rounded-xl border border-gray-100 bg-[#f7f9fb] p-4 dark:border-[#1a3a4f] dark:bg-[#0a1622]">
                              <div className="mb-3 flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <h5 className="truncate text-sm font-black text-[#041329] dark:text-white">{team.name}</h5>
                                  <p className="mt-1 text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4]">{team.activeDoctorsCount} medico{team.activeDoctorsCount === 1 ? '' : 's'} ativo{team.activeDoctorsCount === 1 ? '' : 's'}</p>
                                </div>
                                <span className={team.isActive ? 'rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-black text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'rounded-full bg-gray-200 px-2.5 py-1 text-[11px] font-black text-gray-700 dark:bg-white/10 dark:text-[#b9c7e4]'}>{team.isActive ? 'Ativa' : 'Inativa'}</span>
                              </div>
                              <div className="flex gap-2">
                                <select aria-label={`Setor da equipe ${team.name}`} value={selectedSector} onChange={event => setSectorByTeam(current => ({ ...current, [team.id]: event.target.value }))} className="min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-bold text-[#041329] outline-none focus:border-[#00dce5] focus:ring-2 focus:ring-[#00dce5]/30 dark:border-[#1a3a4f] dark:bg-[#041329] dark:text-white">
                                  {sectors.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
                                </select>
                                <button type="button" onClick={() => void handleSaveOrganization(team)} disabled={savingTeamId === team.id || selectedSector === team.sectorId} aria-label={`Salvar setor da equipe ${team.name}`} title="Salvar setor" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#00dce5] text-[#041329] transition hover:bg-[#00c4cc] disabled:cursor-not-allowed disabled:opacity-40">
                                  {savingTeamId === team.id ? <Loader2 size={17} className="animate-spin" /> : <Save size={17} />}
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
