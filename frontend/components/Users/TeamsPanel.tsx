'use client';

import { FormEvent, useState } from 'react';
import { AlertCircle, Check, Loader2, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type {
  HospitalSector,
  HospitalTeamCreate,
  HospitalTeamListItem,
  HospitalTeamUpdate,
} from '@/types';
import { ApiError } from '@/lib/api';

interface TeamsPanelProps {
  teams: HospitalTeamListItem[];
  sectors: HospitalSector[];
  loading: boolean;
  error: string;
  onCreateTeam: (payload: HospitalTeamCreate) => Promise<HospitalTeamListItem>;
  onUpdateTeam: (teamId: string, payload: HospitalTeamUpdate) => Promise<HospitalTeamListItem>;
  onDeleteTeam: (teamId: string) => Promise<HospitalTeamListItem>;
  onChanged: () => void;
}

function teamErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) {
    return 'Já existe uma equipe com esse nome neste hospital.';
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return 'Não foi possível salvar a equipe.';
}

export function TeamsPanel({
  teams,
  sectors,
  loading,
  error,
  onCreateTeam,
  onUpdateTeam,
  onDeleteTeam,
  onChanged,
}: TeamsPanelProps) {
  const [newName, setNewName] = useState('');
  const [selectedSectorId, setSelectedSectorId] = useState('');
  const [newSectorName, setNewSectorName] = useState('');
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [updatingTeamId, setUpdatingTeamId] = useState<string | null>(null);
  const [deleteConfirmTeamId, setDeleteConfirmTeamId] = useState<string | null>(null);
  const [deactivateConfirmTeamId, setDeactivateConfirmTeamId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      setFormError('Informe o nome da equipe.');
      return;
    }
    const sectorId = selectedSectorId === 'new' ? null : selectedSectorId || null;
    const sectorName = newSectorName.trim();
    if (!sectorId && !sectorName) {
      setFormError('Selecione um setor ou informe o nome de um novo setor.');
      return;
    }

    setSubmitting(true);
    setFormError('');
    try {
      await onCreateTeam(sectorId ? { name, sectorId } : { name, newSectorName: sectorName });
      setNewName('');
      setSelectedSectorId('');
      setNewSectorName('');
      onChanged();
    } catch (createError: unknown) {
      setFormError(teamErrorMessage(createError));
    } finally {
      setSubmitting(false);
    }
  };

  const startEditing = (team: HospitalTeamListItem) => {
    setEditingTeamId(team.id);
    setEditingName(team.name);
    setFormError('');
  };

  const cancelEditing = () => {
    setEditingTeamId(null);
    setEditingName('');
  };

  const saveEditing = async (teamId: string) => {
    const name = editingName.trim();
    if (!name) {
      setFormError('Informe o nome da equipe.');
      return;
    }

    setUpdatingTeamId(teamId);
    setFormError('');
    try {
      await onUpdateTeam(teamId, { name });
      cancelEditing();
      onChanged();
    } catch (updateError: unknown) {
      setFormError(teamErrorMessage(updateError));
    } finally {
      setUpdatingTeamId(null);
    }
  };

  const deleteTeam = async (team: HospitalTeamListItem) => {
    if (deleteConfirmTeamId !== team.id) {
      setDeleteConfirmTeamId(team.id);
      setFormError('');
      return;
    }

    setUpdatingTeamId(team.id);
    setFormError('');
    try {
      await onDeleteTeam(team.id);
      setDeleteConfirmTeamId(null);
      onChanged();
    } catch (deleteError: unknown) {
      if (deleteError instanceof ApiError && deleteError.status === 409) {
        // O backend explica qual regra barrou (equipe ainda ativa, por exemplo).
        // Repetir a mensagem aqui já deixou o painel dizendo o motivo errado.
        setFormError(deleteError.message || 'Não foi possível excluir a equipe.');
      } else if (deleteError instanceof Error && deleteError.message) {
        setFormError(deleteError.message);
      } else {
        setFormError('Não foi possível excluir a equipe.');
      }
      setDeleteConfirmTeamId(null);
    } finally {
      setUpdatingTeamId(null);
    }
  };

  const toggleTeamStatus = async (team: HospitalTeamListItem) => {
    // Desativar encerra os vínculos dos médicos, que ficam sem equipe principal
    // até serem realocados. Com gente vinculada isso é destrutivo demais para um
    // clique só, então pede confirmação — reativar não precisa.
    const willDeactivate = team.isActive;
    if (willDeactivate && team.activeDoctorsCount > 0 && deactivateConfirmTeamId !== team.id) {
      setDeactivateConfirmTeamId(team.id);
      setFormError(
        `Desativar encerra o vínculo de ${team.activeDoctorsCount} médico${
          team.activeDoctorsCount !== 1 ? 's' : ''
        } com esta equipe. Clique novamente para confirmar.`
      );
      return;
    }

    setUpdatingTeamId(team.id);
    setFormError('');
    try {
      await onUpdateTeam(team.id, { isActive: !team.isActive });
      setDeactivateConfirmTeamId(null);
      onChanged();
    } catch (updateError: unknown) {
      setFormError(teamErrorMessage(updateError));
      setDeactivateConfirmTeamId(null);
    } finally {
      setUpdatingTeamId(null);
    }
  };

  return (
    <section className="bg-white dark:bg-[#0d1c32] rounded-[2rem] md:rounded-[2.5rem] p-4 sm:p-8 lg:p-10 border border-transparent dark:border-[#00dce5]/20">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-2xl font-black text-[#041329] dark:text-white tracking-tight">
            Equipes
          </h2>
          <p className="text-sm font-semibold text-[#76849f] dark:text-[#b9c7e4] mt-1">
            Organize vínculos principais dos médicos por equipe hospitalar.
          </p>
        </div>

        <form onSubmit={handleCreate} className="grid w-full gap-2 sm:grid-cols-2 lg:max-w-2xl">
          <label htmlFor="new-team-name" className="sr-only">
            Nome da nova equipe
          </label>
          <input
            id="new-team-name"
            type="text"
            value={newName}
            onChange={event => setNewName(event.target.value)}
            placeholder="Nome da equipe"
            className="min-w-0 flex-1 px-4 py-2.5 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#0a1622] text-[#041329] dark:text-white placeholder-[#76849f] focus:outline-none focus:ring-2 focus:ring-[#00dce5]"
          />
          <label htmlFor="new-team-sector" className="sr-only">
            Setor da nova equipe
          </label>
          <select
            id="new-team-sector"
            value={selectedSectorId}
            onChange={event => setSelectedSectorId(event.target.value)}
            className="min-w-0 px-4 py-2.5 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#0a1622] text-[#041329] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00dce5]"
          >
            <option value="">Selecionar setor</option>
            {sectors.map(sector => (
              <option key={sector.id} value={sector.id}>
                {sector.name}
              </option>
            ))}
            <option value="new">Criar novo setor</option>
          </select>
          {selectedSectorId === 'new' && (
            <>
              <label htmlFor="new-sector-name" className="sr-only">
                Nome do novo setor
              </label>
              <input
                id="new-sector-name"
                type="text"
                value={newSectorName}
                onChange={event => setNewSectorName(event.target.value)}
                placeholder="Nome do novo setor"
                className="min-w-0 px-4 py-2.5 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#0a1622] text-[#041329] dark:text-white placeholder-[#76849f] focus:outline-none focus:ring-2 focus:ring-[#00dce5]"
              />
              <span aria-hidden="true" />
            </>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#00dce5] text-[#041329] text-sm font-bold rounded-xl hover:bg-[#00c4cc] transition-colors disabled:opacity-60 sm:col-span-2"
          >
            {submitting ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
            Criar equipe
          </button>
        </form>
      </div>

      {(error || formError) && (
        <div className="mt-5 flex items-center gap-2 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl">
          <AlertCircle size={16} className="text-red-500 flex-shrink-0" />
          <p className="text-sm text-red-700 dark:text-red-400">{formError || error}</p>
        </div>
      )}

      {loading ? (
        <div className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[...Array(3)].map((_, index) => (
            <div key={index} className="h-28 bg-gray-100 dark:bg-[#0a1622] rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : teams.length === 0 ? (
        <div className="mt-6 py-14 text-center rounded-2xl border border-dashed border-gray-200 dark:border-[#1a3a4f]">
          <p className="font-semibold text-[#041329] dark:text-white">Nenhuma equipe cadastrada</p>
          <p className="text-sm text-[#76849f] dark:text-[#b9c7e4] mt-1">
            Crie uma equipe para começar a vincular médicos.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {teams.map(team => {
            const isEditing = editingTeamId === team.id;
            const isUpdating = updatingTeamId === team.id;

            return (
              <div
                key={team.id}
                className="rounded-2xl border border-gray-100 dark:border-[#1a3a4f] bg-[#f7f9fb] dark:bg-[#0a1622] p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <label className="block">
                        <span className="sr-only">Nome da equipe</span>
                        <input
                          type="text"
                          value={editingName}
                          onChange={event => setEditingName(event.target.value)}
                          className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-white dark:bg-[#041329] text-[#041329] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00dce5]"
                        />
                      </label>
                    ) : (
                      <h3 className="truncate text-base font-black text-[#041329] dark:text-white">
                        {team.name}
                      </h3>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${
                          team.isActive
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                            : 'bg-gray-200 text-gray-700 dark:bg-[#1a3a4f] dark:text-[#b9c7e4]'
                        }`}
                      >
                        {team.isActive ? 'Ativa' : 'Inativa'}
                      </span>
                      <span className="text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4]">
                        {team.activeDoctorsCount} médico
                        {team.activeDoctorsCount !== 1 ? 's' : ''} ativo
                        {team.activeDoctorsCount !== 1 ? 's' : ''}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => saveEditing(team.id)}
                          disabled={isUpdating}
                          aria-label="Salvar nome da equipe"
                          className="p-2 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 disabled:opacity-60"
                        >
                          {isUpdating ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                        </button>
                        <button
                          type="button"
                          onClick={cancelEditing}
                          aria-label="Cancelar edição"
                          className="p-2 rounded-lg text-[#76849f] hover:bg-white dark:hover:bg-[#041329]"
                        >
                          <X size={15} />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => startEditing(team)}
                          aria-label="Editar equipe"
                          className="p-2 rounded-lg text-[#76849f] hover:bg-white dark:hover:bg-[#041329] hover:text-blue-400"
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleTeamStatus(team)}
                          disabled={isUpdating}
                          aria-label={
                            deactivateConfirmTeamId === team.id
                              ? 'Confirmar desativação da equipe'
                              : team.isActive
                                ? 'Desativar equipe'
                                : 'Reativar equipe'
                          }
                          title={
                            team.isActive
                              ? 'Desativar equipe. Os vínculos dos médicos são encerrados e a equipe fica disponível para exclusão.'
                              : 'Reativar equipe'
                          }
                          className={`p-2 rounded-lg disabled:opacity-60 ${
                            deactivateConfirmTeamId === team.id
                              ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                              : 'text-[#76849f] hover:bg-white dark:hover:bg-[#041329] hover:text-[#00dce5]'
                          }`}
                        >
                          {isUpdating ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                        </button>
                        {/* Excluir é o segundo passo: só libera depois de desativar,
                            que é reversível e já encerra os vínculos. */}
                        <button
                          type="button"
                          onClick={() => deleteTeam(team)}
                          disabled={isUpdating || team.isActive}
                          aria-label={
                            deleteConfirmTeamId === team.id
                              ? 'Confirmar exclusão da equipe'
                              : 'Excluir equipe'
                          }
                          title={
                            team.isActive
                              ? 'Desative a equipe antes de excluí-la.'
                              : deleteConfirmTeamId === team.id
                                ? 'Clique novamente para confirmar a exclusão'
                                : 'Excluir equipe'
                          }
                          className={`p-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed ${
                            deleteConfirmTeamId === team.id
                              ? 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'
                              : 'text-[#76849f] enabled:hover:bg-white dark:enabled:hover:bg-[#041329] enabled:hover:text-red-500'
                          }`}
                        >
                          {isUpdating ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
