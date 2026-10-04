'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search, Edit2, Trash2, UserPlus, X, Check, Star,
  ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Activity,
  AlertCircle, Loader2, UsersRound, SearchCheck, Link2,
} from 'lucide-react';
import type {
  CreateUserRequest,
  HospitalTeamListItem,
  PrimaryTeamRef,
  ResendInviteStatus,
  ResendInviteViewModel,
  User,
} from '@/types';
import { ApiError, teamsApi, userApi } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { UserRoleEditor } from '@/components/UserRoleEditor';
import { useOptionalAuthContext } from '@/lib/contexts/AuthContext';
import { InviteLinkModal } from './InviteLinkModal';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const roleLabel = (role: string) => (role === 'manager' ? 'Gestor' : 'Médico');
const roleBadge = (role: string) =>
  role === 'manager'
    ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300'
    : 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300';
const activationLabel = (status?: User['activation_status']) =>
  status === 'active' ? 'Login realizado' : 'Login pendente';
const activationBadge = (status?: User['activation_status']) =>
  status === 'active'
    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
    : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300';

const initials = (name: string) =>
  name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const isUserActive = (user: User) => user.is_active ?? !user.deleted_at;

const canResendInvite = (user: User) =>
  user.activation_status === 'pending' && isUserActive(user);

const makeIdempotencyKey = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const RESEND_COOLDOWN_STORAGE_VERSION = 'v1';

type PersistedResendCooldown = {
  retryUntil: number;
  kind: 'quota' | 'manager_rate_limit';
};

function getResendCooldownStorageKey(hospitalId: string, userId: string): string {
  return `sl-academy:invite-resend-cooldown:${RESEND_COOLDOWN_STORAGE_VERSION}:${hospitalId}:${userId}`;
}

function readResendCooldown(hospitalId: string, userId: string): PersistedResendCooldown | null {
  if (typeof window === 'undefined' || !hospitalId) return null;
  try {
    const raw = window.sessionStorage.getItem(getResendCooldownStorageKey(hospitalId, userId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const value = parsed as Partial<PersistedResendCooldown>;
    const retryUntil = value.retryUntil;
    if (typeof retryUntil !== 'number' || !Number.isSafeInteger(retryUntil) || retryUntil <= Date.now()) {
      window.sessionStorage.removeItem(getResendCooldownStorageKey(hospitalId, userId));
      return null;
    }
    if (value.kind !== 'quota' && value.kind !== 'manager_rate_limit') return null;
    return { retryUntil, kind: value.kind };
  } catch {
    return null;
  }
}

function persistResendCooldown(hospitalId: string, userId: string, cooldown: PersistedResendCooldown): void {
  if (typeof window === 'undefined' || !hospitalId) return;
  try {
    window.sessionStorage.setItem(
      getResendCooldownStorageKey(hospitalId, userId),
      JSON.stringify(cooldown),
    );
  } catch {
    // Cooldowns remain best-effort when sessionStorage is unavailable.
  }
}

function removeResendCooldown(hospitalId: string, userId: string): void {
  if (typeof window === 'undefined' || !hospitalId) return;
  try {
    window.sessionStorage.removeItem(getResendCooldownStorageKey(hospitalId, userId));
  } catch {
    // Ignore storage failures; the in-memory deadline is still authoritative for this view.
  }
}

// ─── Invite Modal ─────────────────────────────────────────────────────────────

function InviteModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [form, setForm] = useState<CreateUserRequest>({ email: '', full_name: '', role: 'doctor' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [inviteResult, setInviteResult] = useState<ResendInviteViewModel | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.email || !form.full_name) { setError('Preencha todos os campos obrigatórios.'); return; }
    setLoading(true);
    setError('');
    try {
      const result = await userApi.invite(form);
      onSuccess();
      if (result.invite_link) {
        setInviteResult({
          userId: result.user_id,
          email: result.email,
          status: 'resent',
          inviteLink: result.invite_link,
        });
      } else {
        onClose();
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao convidar utilizador.'));
    } finally {
      setLoading(false);
    }
  };

  if (inviteResult) {
    const invitedUser: User = {
      id: inviteResult.userId,
      email: inviteResult.email,
      full_name: form.full_name,
      role: form.role,
      is_focal_point: false,
      created_at: new Date().toISOString(),
      activation_status: 'pending',
    };
    return (
      <InviteLinkModal
        user={invitedUser}
        operationKey={makeIdempotencyKey('initial-invite')}
        initialResult={inviteResult}
        mode="initial"
        onClose={onClose}
        onReleased={() => undefined}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto sm:items-center bg-black/60 backdrop-blur-sm p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 w-full max-w-md border border-transparent dark:border-[#00dce5]/20 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-black text-[#041329] dark:text-white">
            Convidar Utilizador
          </h3>
          <button onClick={onClose} className="text-[#76849f] hover:text-[#041329] dark:hover:text-white transition-colors">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-1.5">
              Email *
            </label>
            <input
              type="email"
              value={form.email}
              onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
              placeholder="medico@hospital.com"
              className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-[#1a3a4f] bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white placeholder-[#76849f] focus:outline-none focus:ring-2 focus:ring-[#00dce5] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-1.5">
              Nome Completo *
            </label>
            <input
              type="text"
              value={form.full_name}
              onChange={e => setForm(f => ({ ...f, full_name: e.target.value }))}
              placeholder="Dr. João Silva"
              className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-[#1a3a4f] bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white placeholder-[#76849f] focus:outline-none focus:ring-2 focus:ring-[#00dce5] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-1.5">
              Papel
            </label>
            <div className="grid grid-cols-2 gap-3">
              {(['doctor', 'manager'] as const).map(r => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setForm(f => ({ ...f, role: r }))}
                  className={`py-3 rounded-xl text-sm font-semibold border transition-all ${
                    form.role === r
                      ? 'border-[#00dce5] bg-[#00dce5]/10 text-[#00dce5]'
                      : 'border-gray-200 dark:border-[#1a3a4f] text-[#76849f] dark:text-[#b9c7e4] hover:border-[#00dce5]/50'
                  }`}
                >
                  {roleLabel(r)}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl">
              <AlertCircle size={16} className="text-red-500 flex-shrink-0" />
              <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
            </div>
          )}

          <p className="text-xs text-[#76849f] dark:text-[#b9c7e4] leading-relaxed">
            Será gerado um link de convite para você copiar e enviar ao usuário (WhatsApp, e-mail pessoal, etc).
          </p>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 rounded-xl border border-gray-200 dark:border-[#1a3a4f] text-sm font-semibold text-[#76849f] hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-3 rounded-xl bg-[#00dce5] text-[#041329] text-sm font-bold hover:bg-[#00c4cc] transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
              {loading ? 'Convidando...' : 'Gerar Link de Convite'}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

// ─── Edit Modal ───────────────────────────────────────────────────────────────

function EditModal({ user, onClose, onSuccess }: { user: User; onClose: () => void; onSuccess: () => void }) {
  const [isFocal, setIsFocal] = useState(user.is_focal_point);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async () => {
    if (isFocal === user.is_focal_point) return;
    setLoading(true);
    setError('');
    try {
      const response = await userApi.update(user.id, { is_focal_point: isFocal });
      if (response.status !== 'updated') throw new Error('Unexpected user update response');
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao atualizar utilizador.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto sm:items-center bg-black/60 backdrop-blur-sm p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 w-full max-w-md border border-transparent dark:border-[#00dce5]/20 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-black text-[#041329] dark:text-white">Editar Utilizador</h3>
          <button onClick={onClose} className="text-[#76849f] hover:text-[#041329] dark:hover:text-white transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className="space-y-5">
          {/* Identity (read-only) */}
          <div className="flex items-center gap-3 p-4 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl">
            <div className="w-10 h-10 rounded-full bg-[#00dce5]/20 flex items-center justify-center text-[#00dce5] font-bold text-sm">
              {initials(user.full_name)}
            </div>
            <div>
              <p className="font-semibold text-[#041329] dark:text-white text-sm">{user.full_name}</p>
              <p className="text-xs text-[#76849f] dark:text-[#b9c7e4]">{user.email}</p>
            </div>
          </div>

          {/* Role */}
          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wide text-[#76849f] dark:text-[#b9c7e4]">
              Papel administrativo
            </label>
            <UserRoleEditor user={user} onUpdated={onSuccess} />
          </div>

          {/* Focal point toggle */}
          <div className="flex items-center justify-between p-4 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl">
            <div>
              <p className="text-sm font-semibold text-[#041329] dark:text-white">Ponto Focal</p>
              <p className="text-xs text-[#76849f] dark:text-[#b9c7e4] mt-0.5">
                Acesso de supervisão a todas as trilhas
              </p>
            </div>
            <button
              onClick={() => setIsFocal(v => !v)}
              className={`w-12 h-6 rounded-full transition-colors relative ${isFocal ? 'bg-[#00dce5]' : 'bg-gray-300 dark:bg-[#1a3a4f]'}`}
            >
              <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-all ${isFocal ? 'left-6' : 'left-0.5'}`} />
            </button>
          </div>

          {error && (
            <div className="flex items-center gap-2 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl">
              <AlertCircle size={16} className="text-red-500 flex-shrink-0" />
              <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
            </div>
          )}

          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 py-3 rounded-xl border border-gray-200 dark:border-[#1a3a4f] text-sm font-semibold text-[#76849f] hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors"
            >
              Cancelar
            </button>
            <button
              onClick={() => void handleSave()}
              disabled={loading || isFocal === user.is_focal_point}
              className="flex-1 py-3 rounded-xl bg-[#00dce5] text-[#041329] text-sm font-bold hover:bg-[#00c4cc] transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
              {loading ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

// ─── Activity Modal ───────────────────────────────────────────────────────────

interface ActivityStats {
  doubts: number;
  testAttempts: number;
  mlTasks: number;
}

function ActivityModal({ user, onClose }: { user: User; onClose: () => void }) {
  const [stats, setStats] = useState<ActivityStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${API_URL}/api/admin/stats/users/${user.id}`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : Promise.reject(r))
      .then((data: { doubts_count: number; attempts_count: number; tasks_count: number }) => {
        setStats({
          doubts: data.doubts_count,
          testAttempts: data.attempts_count,
          mlTasks: data.tasks_count,
        });
      })
      .catch(() => setStats({ doubts: 0, testAttempts: 0, mlTasks: 0 }))
      .finally(() => setLoading(false));
  }, [user.id]);

  const items = [
    { label: 'Dúvidas enviadas', value: stats?.doubts ?? 0 },
    { label: 'Testes realizados', value: stats?.testAttempts ?? 0 },
    { label: 'Tarefas ML', value: stats?.mlTasks ?? 0 },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto sm:items-center bg-black/60 backdrop-blur-sm p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 w-full max-w-md border border-transparent dark:border-[#00dce5]/20 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-black text-[#041329] dark:text-white">Atividade</h3>
          <button onClick={onClose} className="text-[#76849f] hover:text-[#041329] dark:hover:text-white transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Identity */}
        <div className="flex items-center gap-3 mb-6 p-4 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl">
          <div className="w-10 h-10 rounded-full bg-[#00dce5]/20 flex items-center justify-center text-[#00dce5] font-bold text-sm">
            {initials(user.full_name)}
          </div>
          <div>
            <p className="font-semibold text-[#041329] dark:text-white text-sm">{user.full_name}</p>
            <p className="text-xs text-[#76849f] dark:text-[#b9c7e4]">Membro desde {fmtDate(user.created_at)}</p>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 size={28} className="animate-spin text-[#00dce5]" />
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-3 mb-6">
            {items.map(item => (
              <div key={item.label} className="bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl p-4 text-center">
                <div className="text-2xl font-black text-[#041329] dark:text-white">{item.value}</div>
                <div className="text-xs text-[#76849f] dark:text-[#b9c7e4] mt-1 leading-tight">{item.label}</div>
              </div>
            ))}
          </div>
        )}

        <button
          onClick={onClose}
          className="w-full py-3 rounded-xl border border-gray-200 dark:border-[#1a3a4f] text-sm font-semibold text-[#76849f] hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors"
        >
          Fechar
        </button>
      </motion.div>
    </div>
  );
}

// ─── Delete Confirm ───────────────────────────────────────────────────────────

function DeleteConfirm({ user, onClose, onSuccess }: { user: User; onClose: () => void; onSuccess: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleDelete = async () => {
    setLoading(true);
    try {
      await userApi.delete(user.id);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao remover utilizador.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto sm:items-center bg-black/60 backdrop-blur-sm p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 w-full max-w-sm border border-transparent dark:border-red-500/20 shadow-2xl"
      >
        <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center mx-auto mb-4">
          <Trash2 size={22} className="text-red-500" />
        </div>
        <h3 className="text-lg font-black text-[#041329] dark:text-white text-center mb-2">Remover utilizador?</h3>
        <p className="text-sm text-[#76849f] dark:text-[#b9c7e4] text-center mb-6">
          <span className="font-semibold text-[#041329] dark:text-white">{user.full_name}</span> perderá acesso à plataforma. Esta ação pode ser revertida pelo suporte.
        </p>

        {error && (
          <div className="flex items-center gap-2 p-3 mb-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl">
            <AlertCircle size={16} className="text-red-500 flex-shrink-0" />
            <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
          </div>
        )}

        <div className="flex gap-3">
          <button onClick={onClose} className="flex-1 py-3 rounded-xl border border-gray-200 dark:border-[#1a3a4f] text-sm font-semibold text-[#76849f] hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors">
            Cancelar
          </button>
          <button
            onClick={handleDelete}
            disabled={loading}
            className="flex-1 py-3 rounded-xl bg-red-500 text-white text-sm font-bold hover:bg-red-600 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
            {loading ? 'Removendo...' : 'Remover'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}

// ─── Doctor Team Assignment ──────────────────────────────────────────────────

interface DoctorTeamAssignmentControlProps {
  user: User;
  teams: HospitalTeamListItem[];
  loading: boolean;
  onChanged: (userId: string, primaryTeam: PrimaryTeamRef | null) => void;
  onTeamsChanged: () => void;
}

function assignmentErrorMessage(error: unknown): string {
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return 'Não foi possível alterar o vínculo. A equipe ou médico não existe neste hospital.';
  }

  return getErrorMessage(error, 'Não foi possível alterar a equipe principal.');
}

function DoctorTeamAssignmentControl({
  user,
  teams,
  loading,
  onChanged,
  onTeamsChanged,
}: DoctorTeamAssignmentControlProps) {
  const [selectedTeamId, setSelectedTeamId] = useState(user.primary_team?.id ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setSelectedTeamId(user.primary_team?.id ?? '');
  }, [user.primary_team?.id]);

  const activeTeams = useMemo(() => teams.filter(team => team.isActive), [teams]);
  const currentInactiveTeam = useMemo(
    () =>
      user.primary_team
        ? teams.find(team => team.id === user.primary_team?.id && !team.isActive)
        : undefined,
    [teams, user.primary_team]
  );

  const applyTeamChange = async (nextTeamId: string) => {
    const previousTeamId = user.primary_team?.id ?? '';
    setSelectedTeamId(nextTeamId);
    setSaving(true);
    setError('');

    try {
      if (nextTeamId) {
        await teamsApi.assignDoctor(
          nextTeamId,
          { doctorId: user.id, role: 'member', isPrimary: true },
          makeIdempotencyKey('doctor-team-assignment')
        );
        const nextTeam = teams.find(team => team.id === nextTeamId);
        onChanged(user.id, nextTeam ? { id: nextTeam.id, name: nextTeam.name } : null);
      } else if (previousTeamId) {
          await teamsApi.removePrimaryDoctor(
          previousTeamId,
          user.id,
          makeIdempotencyKey('doctor-team-assignment-remove')
        );
        onChanged(user.id, null);
      }

      onTeamsChanged();
    } catch (assignmentError: unknown) {
      setSelectedTeamId(previousTeamId);
      setError(assignmentErrorMessage(assignmentError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-w-0">
      <label htmlFor={`team-${user.id}`} className="sr-only">
        Equipe principal de {user.full_name}
      </label>
      <div className="flex items-center gap-2">
        <select
          id={`team-${user.id}`}
          value={selectedTeamId}
          onChange={event => applyTeamChange(event.target.value)}
          disabled={loading || saving}
          className="w-full px-3 py-2 text-xs border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-white dark:bg-[#041329] text-[#041329] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00dce5] disabled:opacity-60"
          aria-label={`Equipe principal de ${user.full_name}`}
        >
          <option value="">Sem equipe principal</option>
          {currentInactiveTeam && (
            <option value={currentInactiveTeam.id}>
              {currentInactiveTeam.name} (inativa)
            </option>
          )}
          {activeTeams.map(team => (
            <option key={team.id} value={team.id}>
              {team.name}
            </option>
          ))}
        </select>
        {saving && <Loader2 size={15} className="animate-spin text-[#00dce5] flex-shrink-0" />}
      </div>
      {error ? (
        <p className="mt-1 text-xs font-semibold text-red-600 dark:text-red-400">{error}</p>
      ) : (
        <p className="mt-1 text-xs text-[#76849f] dark:text-[#b9c7e4]">
          {user.primary_team?.name ?? 'Sem vínculo de equipe'}
        </p>
      )}
    </div>
  );
}

// ─── Main Table ───────────────────────────────────────────────────────────────

type SortField = 'full_name' | 'role' | 'created_at';
type ResendRowState = {
  operationKey?: string;
  loading?: boolean;
  blocked?: boolean;
  retryUntil?: number;
  retryAfterSeconds?: number;
  cooldownKind?: PersistedResendCooldown['kind'];
  error?: string;
  status?: ResendInviteStatus;
};
type Modal =
  | { type: 'invite' }
  | { type: 'edit'; user: User }
  | { type: 'activity'; user: User }
  | { type: 'delete'; user: User }
  | { type: 'resend'; user: User; operationKey: string; result?: ResendInviteViewModel; initialStatus?: ResendInviteStatus };

interface UsersTableProps {
  refreshKey?: number;
  onRefresh?: () => void;
  teams?: HospitalTeamListItem[];
  teamsLoading?: boolean;
  selectedTeamId?: string;
  onSelectedTeamIdChange?: (teamId: string) => void;
  onTeamAssignmentChanged?: () => void;
}

export function UsersTable({
  refreshKey = 0,
  onRefresh,
  teams = [],
  teamsLoading = false,
  selectedTeamId = 'all',
  onSelectedTeamIdChange,
  onTeamAssignmentChanged,
}: UsersTableProps) {
  const auth = useOptionalAuthContext();
  const authoritativeHospitalId = auth?.user?.hospital_id ?? '';
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [loginFilter, setLoginFilter] = useState('all');
  const [systemFilter, setSystemFilter] = useState('all');
  const [sortField, setSortField] = useState<SortField>('created_at');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<Modal | null>(null);
  const [resendRows, setResendRows] = useState<Record<string, ResendRowState>>({});
  const resendOperations = useRef(new Map<string, { key: string; loading: boolean }>());
  const resendCooldownTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const PER_PAGE = 10;

  useEffect(() => () => {
    resendCooldownTimers.current.forEach(timer => clearTimeout(timer));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await userApi.getAll({
        team_id: selectedTeamId !== 'all' ? selectedTeamId : null,
      });
      setUsers(data);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao carregar utilizadores.'));
    } finally {
      setLoading(false);
    }
  }, [selectedTeamId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const releaseResendCooldown = useCallback((userId: string) => {
    removeResendCooldown(authoritativeHospitalId, userId);
    const timer = resendCooldownTimers.current.get(userId);
    if (timer) clearTimeout(timer);
    resendCooldownTimers.current.delete(userId);
    resendOperations.current.delete(userId);
    setResendRows(current => ({
      ...current,
      [userId]: {
        ...current[userId],
        operationKey: undefined,
        blocked: false,
        retryUntil: undefined,
        retryAfterSeconds: undefined,
        cooldownKind: undefined,
        error: undefined,
      },
    }));
  }, [authoritativeHospitalId]);

  useEffect(() => {
    if (!authoritativeHospitalId || users.length === 0) return;
    const restoredCooldowns = users.flatMap(user => {
      if (!canResendInvite(user)) return [];
      const cooldown = readResendCooldown(authoritativeHospitalId, user.id);
      return cooldown ? [{ userId: user.id, cooldown }] : [];
    });
    setResendRows(current => {
      const next = { ...current };
      restoredCooldowns.forEach(({ userId, cooldown }) => {
        if (next[userId]?.loading) return;
        next[userId] = {
          ...next[userId],
          blocked: true,
          retryUntil: cooldown.retryUntil,
          retryAfterSeconds: Math.max(1, Math.ceil((cooldown.retryUntil - Date.now()) / 1000)),
          cooldownKind: cooldown.kind,
        };
      });
      return next;
    });
    restoredCooldowns.forEach(({ userId, cooldown }) => {
      const timer = setTimeout(
        () => releaseResendCooldown(userId),
        Math.max(0, cooldown.retryUntil - Date.now()),
      );
      resendCooldownTimers.current.set(userId, timer);
    });
  }, [authoritativeHospitalId, releaseResendCooldown, users]);

  const filtered = useMemo(() => {
    let list = [...users];
    if (roleFilter !== 'all') list = list.filter(u => u.role === roleFilter);
    if (loginFilter !== 'all') list = list.filter(u => u.activation_status === loginFilter);
    if (systemFilter !== 'all') {
      list = list.filter(u => isUserActive(u) === (systemFilter === 'active'));
    }
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(u => u.full_name.toLowerCase().includes(q) || (u.email ?? '').toLowerCase().includes(q));
    }
    list.sort((a, b) => {
      const av = a[sortField] ?? '';
      const bv = b[sortField] ?? '';
      return sortAsc ? (av < bv ? -1 : 1) : (av > bv ? -1 : 1);
    });
    return list;
  }, [users, roleFilter, loginFilter, systemFilter, search, sortField, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const paginated = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortAsc(v => !v);
    else { setSortField(field); setSortAsc(true); }
    setPage(1);
  };

  const SortIcon = ({ field }: { field: SortField }) =>
    sortField === field
      ? sortAsc ? <ChevronUp size={14} className="inline ml-1" /> : <ChevronDown size={14} className="inline ml-1" />
      : null;

  const handleMutationSuccess = () => {
    load();
    onRefresh?.();
  };

  const resendErrorMessage = (resendError: unknown): string => {
    if (resendError instanceof ApiError) {
      if (resendError.code === 'user_already_active') {
        return 'Este convite não é mais aplicável porque o usuário já foi ativado.';
      }
      if (resendError.code === 'quota_exceeded' || resendError.code === 'resend_rate_limit_exceeded') {
        const retryAfter = resendError.retryAfterSeconds;
        const hasValidRetryAfter = Number.isSafeInteger(retryAfter) && (retryAfter ?? 0) >= 1;
        return hasValidRetryAfter
          ? `${resendError.code === 'quota_exceeded' ? 'Cota deste convite esgotada' : 'Limite de reenvios do gestor atingido'}. Tente novamente em ${retryAfter}s.`
          : resendError.code === 'quota_exceeded'
            ? 'Cota deste convite esgotada. Atualize a lista antes de tentar novamente.'
            : 'Limite de reenvios do gestor atingido. Atualize a lista antes de tentar novamente.';
      }
      if (resendError.code === 'resend_reconciliation_required') {
        return 'A emissão precisa ser reconciliada. Consulte o status antes de tentar novamente.';
      }
      if (resendError.status === 503 || resendError.status === 408) {
        return 'Não foi possível confirmar a emissão. Consulte o status manualmente.';
      }
    }
    return getErrorMessage(resendError, 'Não foi possível reenviar o convite.');
  };

  const resendCooldownMessage = (rowState: ResendRowState): string | undefined => {
    if (!rowState.retryUntil || rowState.retryUntil <= Date.now()) return rowState.error;
    const seconds = rowState.retryAfterSeconds ?? Math.max(1, Math.ceil((rowState.retryUntil - Date.now()) / 1000));
    return `${rowState.cooldownKind === 'quota' ? 'Cota deste convite esgotada' : 'Limite de reenvios do gestor atingido'}. Tente novamente em ${seconds}s.`;
  };

  const clearResendRow = (userId: string) => {
    const timer = resendCooldownTimers.current.get(userId);
    if (timer) clearTimeout(timer);
    resendCooldownTimers.current.delete(userId);
    resendOperations.current.delete(userId);
    removeResendCooldown(authoritativeHospitalId, userId);
    setResendRows(current => {
      const next = { ...current };
      delete next[userId];
      return next;
    });
  };

  const openResendStatus = (user: User, rowState: ResendRowState) => {
    if (!rowState.operationKey || !rowState.status) return;
    setModal({
      type: 'resend',
      user,
      operationKey: rowState.operationKey,
      initialStatus: rowState.status,
    });
  };

  const handleResend = async (user: User) => {
    if (!canResendInvite(user)) return;
    const existingOperation = resendOperations.current.get(user.id);
    const currentRow = resendRows[user.id];
    if (existingOperation?.loading || currentRow?.blocked) return;
    if (currentRow?.status === 'processing' || currentRow?.status === 'ambiguous') {
      openResendStatus(user, currentRow);
      return;
    }

    const operationKey = currentRow?.status === 'completed'
      ? makeIdempotencyKey('resend-invite')
      : currentRow?.operationKey ?? makeIdempotencyKey('resend-invite');
    resendOperations.current.set(user.id, { key: operationKey, loading: true });
    setResendRows(current => ({
      ...current,
      [user.id]: { ...current[user.id], operationKey, loading: true, status: undefined, error: undefined },
    }));

    try {
      const result = await userApi.resendInvite(user.id, operationKey);
      resendOperations.current.set(user.id, { key: operationKey, loading: false });
      setResendRows(current => ({
        ...current,
        [user.id]: { ...current[user.id], operationKey, loading: false, status: 'completed' },
      }));
      setModal({ type: 'resend', user, operationKey, result });
    } catch (resendError: unknown) {
      resendOperations.current.set(user.id, { key: operationKey, loading: false });
      if (resendError instanceof ApiError && resendError.code === 'user_already_active') {
        clearResendRow(user.id);
        await load();
        setError('Este convite não é mais aplicável porque o usuário já foi ativado.');
        return;
      }

      if (resendError instanceof ApiError && (resendError.code === 'quota_exceeded' || resendError.code === 'resend_rate_limit_exceeded')) {
        const retryAfter = resendError.retryAfterSeconds;
        const hasValidRetryAfter = Number.isSafeInteger(retryAfter) && (retryAfter ?? 0) >= 1;
        const cooldownKind: PersistedResendCooldown['kind'] = resendError.code === 'quota_exceeded'
          ? 'quota'
          : 'manager_rate_limit';
        const retryUntil = hasValidRetryAfter ? Date.now() + (retryAfter ?? 0) * 1000 : undefined;
        setResendRows(current => ({
          ...current,
          [user.id]: {
            ...current[user.id],
            operationKey,
            loading: false,
            blocked: hasValidRetryAfter,
            retryUntil,
            retryAfterSeconds: hasValidRetryAfter ? retryAfter : undefined,
            cooldownKind: hasValidRetryAfter ? cooldownKind : undefined,
            error: resendErrorMessage(resendError),
          },
        }));
        if (retryUntil) {
          persistResendCooldown(authoritativeHospitalId, user.id, {
            retryUntil,
            kind: cooldownKind,
          });
          const timer = setTimeout(
            () => releaseResendCooldown(user.id),
            Math.max(0, retryUntil - Date.now()),
          );
          resendCooldownTimers.current.set(user.id, timer);
        }
        return;
      }

      const status = resendError instanceof ApiError && resendError.code === 'resend_reconciliation_required'
        ? 'ambiguous'
        : resendError instanceof ApiError && (resendError.code === 'idempotency_in_progress' || resendError.code === 'resend_in_progress' || resendError.status === 503 || resendError.status === 408)
          ? 'processing'
          : undefined;
      setResendRows(current => ({
        ...current,
        [user.id]: { ...current[user.id], operationKey, loading: false, status, error: resendErrorMessage(resendError) },
      }));
      if (status) setModal({ type: 'resend', user, operationKey, initialStatus: status });
      else setError(resendErrorMessage(resendError));
    }
  };

  const handleResendModalClose = (userId: string, status: ResendInviteStatus) => {
    setModal(null);
    if (status === 'released') {
      clearResendRow(userId);
      return;
    }
    if (status === 'completed') {
      setResendRows(current => ({
        ...current,
        [userId]: { ...current[userId], loading: false, status: 'completed' },
      }));
    }
  };

  const handleTeamAssignmentChanged = (userId: string, primaryTeam: PrimaryTeamRef | null) => {
    setUsers(currentUsers => {
      const updatedUsers = currentUsers.map(user =>
        user.id === userId ? { ...user, primary_team: primaryTeam } : user
      );

      if (selectedTeamId === 'all') {
        return updatedUsers;
      }

      return updatedUsers.filter(user => user.primary_team?.id === selectedTeamId);
    });
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, delay: 0.1 }}
        className="bg-white dark:bg-[#0d1c32] rounded-[2rem] md:rounded-[2.5rem] p-4 sm:p-8 lg:p-10 border border-transparent dark:border-[#00dce5]/20 hover:border-[#00dce5]/30 transition-all"
      >
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-7">
          <h3 className="text-2xl font-black text-[#041329] dark:text-white tracking-tight">Lista de Utilizadores</h3>
          <button
            onClick={() => setModal({ type: 'invite' })}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#00dce5] text-[#041329] text-sm font-bold rounded-xl hover:bg-[#00c4cc] transition-colors"
          >
            <UserPlus size={16} />
            Convidar Utilizador
          </button>
        </div>

        {/* Filters */}
        <div className="flex flex-col md:flex-row gap-3 mb-5">
          <div className="flex-1 relative">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#76849f]" />
            <input
              type="text"
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1); }}
              placeholder="Buscar por nome ou email..."
              className="w-full pl-10 pr-4 py-2.5 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#0a1622] text-[#041329] dark:text-white placeholder-[#76849f] focus:outline-none focus:ring-2 focus:ring-[#00dce5] transition-all"
            />
          </div>
          <select
            value={roleFilter}
            onChange={e => { setRoleFilter(e.target.value); setPage(1); }}
            className="px-4 py-2.5 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#0a1622] text-[#041329] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00dce5] transition-all"
          >
            <option value="all">Todos os papéis</option>
            <option value="doctor">Médicos</option>
            <option value="manager">Gestores</option>
          </select>
          <select
            value={loginFilter}
            onChange={e => { setLoginFilter(e.target.value); setPage(1); }}
            className="px-4 py-2.5 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#0a1622] text-[#041329] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00dce5] transition-all"
            aria-label="Filtrar por login"
          >
            <option value="all">Todos os logins</option>
            <option value="active">Login realizado</option>
            <option value="pending">Login pendente</option>
          </select>
          <select
            value={systemFilter}
            onChange={e => { setSystemFilter(e.target.value); setPage(1); }}
            className="px-4 py-2.5 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#0a1622] text-[#041329] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00dce5] transition-all"
            aria-label="Filtrar por status no sistema"
          >
            <option value="all">Ativos e inativos</option>
            <option value="active">Ativos no sistema</option>
            <option value="inactive">Inativos no sistema</option>
          </select>
          <select
            value={selectedTeamId}
            onChange={e => {
              onSelectedTeamIdChange?.(e.target.value);
              setPage(1);
            }}
            disabled={teamsLoading}
            className="px-4 py-2.5 text-sm border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#0a1622] text-[#041329] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00dce5] transition-all disabled:opacity-60"
            aria-label="Filtrar por equipe"
          >
            <option value="all">Todas as equipes</option>
            {teams.map(team => (
              <option key={team.id} value={team.id}>
                {team.name}
                {team.isActive ? '' : ' (inativa)'}
              </option>
            ))}
          </select>
        </div>

        <p className="text-xs text-[#76849f] dark:text-[#b9c7e4] mb-5">
          {filtered.length} utilizador{filtered.length !== 1 ? 'es' : ''} encontrado{filtered.length !== 1 ? 's' : ''}
        </p>

        {/* Error */}
        {error && (
          <div className="flex items-center gap-2 p-4 mb-5 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl">
            <AlertCircle size={16} className="text-red-500 flex-shrink-0" />
            <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
          </div>
        )}

        {/* Table */}
        {loading ? (
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-14 bg-gray-100 dark:bg-[#0a1622] rounded-xl animate-pulse" />
            ))}
          </div>
        ) : paginated.length === 0 ? (
          <div className="py-20 text-center">
            <div className="w-14 h-14 rounded-full bg-[#f7f9fb] dark:bg-[#041329] flex items-center justify-center mx-auto mb-4">
              <Search size={26} className="text-[#76849f]" />
            </div>
            <p className="font-semibold text-[#041329] dark:text-white">Nenhum utilizador encontrado</p>
            <p className="text-sm text-[#76849f] dark:text-[#b9c7e4] mt-1">Ajuste os filtros ou convide um novo utilizador</p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-gray-100 dark:border-[#1a3a4f]">
            <table className="w-full table-fixed">
              <thead className="bg-[#f7f9fb] dark:bg-[#0a1622]">
                <tr>
                  <th
                    onClick={() => handleSort('full_name')}
                    className="w-[14%] px-3 sm:px-4 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide cursor-pointer hover:text-[#00dce5] transition-colors"
                  >
                    Utilizador <SortIcon field="full_name" />
                  </th>
                  <th className="hidden w-[16%] sm:table-cell px-4 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    Email
                  </th>
                  <th
                    onClick={() => handleSort('role')}
                    className="w-[9%] px-3 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide cursor-pointer hover:text-[#00dce5] transition-colors"
                  >
                    Papel <SortIcon field="role" />
                  </th>
                  <th className="hidden w-[14%] md:table-cell px-3 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    Login
                  </th>
                  <th className="hidden w-[8%] md:table-cell px-3 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    Sistema
                  </th>
                  <th className="w-[20%] px-3 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    Equipe principal
                  </th>
                  <th className="w-[19%] px-3 py-3.5 text-right text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody>
                {paginated.map((u, i) => (
                  <motion.tr
                    key={u.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.04 }}
                    className={`border-t border-gray-100 dark:border-[#1a3a4f] hover:bg-[#f7f9fb] dark:hover:bg-[#0a1622] transition-colors ${isUserActive(u) ? '' : 'opacity-65'}`}
                  >
                    {/* Name */}
                    <td className="px-3 sm:px-4 py-3 sm:py-4">
                      <div className="flex items-center gap-2 sm:gap-3">
                        <div className="w-8 h-8 rounded-full bg-[#00dce5]/15 flex items-center justify-center text-[#00dce5] text-xs font-bold flex-shrink-0">
                          {initials(u.full_name)}
                        </div>
                        <div className="min-w-0">
                          <span className="block truncate font-semibold text-sm text-[#041329] dark:text-white">{u.full_name}</span>
                          <div className="mt-1 flex flex-wrap gap-1 md:hidden">
                            <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${activationBadge(u.activation_status)}`}>
                              {activationLabel(u.activation_status)}
                            </span>
                            <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${isUserActive(u) ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                              {isUserActive(u) ? 'Ativo' : 'Inativo'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>
                    {/* Email */}
                    <td className="hidden truncate sm:table-cell px-4 py-4 text-sm text-[#76849f] dark:text-[#b9c7e4]" title={u.email}>{u.email}</td>
                    {/* Role */}
                    <td className="px-3 py-4">
                      <div className="flex items-center gap-2">
                        <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold ${roleBadge(u.role)}`}>
                          {roleLabel(u.role)}
                        </span>
                        {u.is_focal_point && (
                          <Star size={16} className="fill-amber-400 text-amber-400" aria-label="Ponto focal" />
                        )}
                      </div>
                    </td>
                    {/* Activation */}
                    <td className="hidden md:table-cell px-3 py-4">
                      <div className="space-y-1">
                        <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${activationBadge(u.activation_status)}`}>
                          {activationLabel(u.activation_status)}
                        </span>
                        {u.activation_status === 'active' && (u.last_sign_in_at || u.activated_at) && (
                          <p className="whitespace-nowrap text-[10px] text-[#76849f] dark:text-[#b9c7e4]">
                            Último: {fmtDateTime(u.last_sign_in_at || u.activated_at || '')}
                          </p>
                        )}
                      </div>
                    </td>
                    {/* System status */}
                    <td className="hidden md:table-cell px-3 py-4">
                      <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${isUserActive(u) ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
                        {isUserActive(u) ? 'Ativo' : 'Inativo'}
                      </span>
                    </td>
                    {/* Team */}
                    <td className="px-3 py-4">
                      {u.role === 'doctor' && isUserActive(u) ? (
                        <DoctorTeamAssignmentControl
                          user={u}
                          teams={teams}
                          loading={teamsLoading}
                          onChanged={handleTeamAssignmentChanged}
                          onTeamsChanged={onTeamAssignmentChanged ?? (() => undefined)}
                        />
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-[#76849f] dark:bg-[#041329] dark:text-[#b9c7e4]">
                          <UsersRound size={12} />
                          Não aplicável
                        </span>
                      )}
                    </td>
                    {/* Actions */}
                    <td className="px-2 sm:px-3 py-3 sm:py-4">
                      <div className="flex items-center justify-end gap-1.5">
                        {canResendInvite(u) && (() => {
                          const rowState = resendRows[u.id];
                          const cooldownActive = Boolean(rowState?.retryUntil && rowState.retryUntil > Date.now());
                          const statusCheckOnly = rowState?.status === 'processing'
                            || rowState?.status === 'ambiguous';
                          const disabled = Boolean(rowState?.loading || rowState?.blocked || cooldownActive);
                          return (
                            <div className="flex flex-col items-end gap-1">
                              <button
                                type="button"
                                onClick={() => statusCheckOnly ? openResendStatus(u, rowState) : void handleResend(u)}
                                disabled={disabled}
                                title={statusCheckOnly ? 'Consultar resultado' : 'Criar convite'}
                                aria-label={`${statusCheckOnly ? 'Consultar resultado' : 'Criar convite'} para ${u.full_name}`}
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#00dce5]/40 px-2.5 py-1.5 text-xs font-bold text-[#087d84] hover:bg-[#00dce5]/10 dark:text-[#5cebf0] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {rowState?.loading ? <Loader2 size={15} className="animate-spin" /> : statusCheckOnly ? <SearchCheck size={15} /> : <Link2 size={15} />}
                                {statusCheckOnly ? 'Consultar' : 'Criar convite'}
                              </button>
                              {rowState?.loading && <span className="max-w-[180px] text-right text-[10px] leading-tight text-[#53627a] dark:text-[#b9c7e4]" aria-live="polite">Reenviando convite...</span>}
                              {rowState && resendCooldownMessage(rowState) && <span className="max-w-[180px] text-right text-[10px] leading-tight text-red-600 dark:text-red-400">{resendCooldownMessage(rowState)}</span>}
                            </div>
                          );
                        })()}
                        {isUserActive(u) && (
                          <>
                            <button
                              onClick={() => setModal({ type: 'activity', user: u })}
                              title="Ver atividade"
                              className="p-2 rounded-lg text-[#76849f] hover:bg-[#f7f9fb] dark:hover:bg-[#041329] hover:text-[#00dce5] transition-colors"
                            >
                              <Activity size={15} />
                            </button>
                            <button
                              onClick={() => setModal({ type: 'edit', user: u })}
                              title="Editar"
                              className="p-2 rounded-lg text-[#76849f] hover:bg-[#f7f9fb] dark:hover:bg-[#041329] hover:text-blue-400 transition-colors"
                            >
                              <Edit2 size={15} />
                            </button>
                            <button
                              onClick={() => setModal({ type: 'delete', user: u })}
                              title="Remover"
                              className="p-2 rounded-lg text-[#76849f] hover:bg-red-50 dark:hover:bg-red-900/20 hover:text-red-500 transition-colors"
                            >
                              <Trash2 size={15} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!loading && filtered.length > PER_PAGE && (
          <div className="mt-5 flex items-center justify-between">
            <p className="text-xs text-[#76849f] dark:text-[#b9c7e4]">Página {page} de {totalPages}</p>
            <div className="flex gap-2">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="p-2 rounded-lg border border-gray-200 dark:border-[#1a3a4f] hover:bg-[#f7f9fb] dark:hover:bg-[#0a1622] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronLeft size={18} className="text-[#76849f]" />
              </button>
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="p-2 rounded-lg border border-gray-200 dark:border-[#1a3a4f] hover:bg-[#f7f9fb] dark:hover:bg-[#0a1622] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronRight size={18} className="text-[#76849f]" />
              </button>
            </div>
          </div>
        )}
      </motion.div>

      {/* Modals */}
      <AnimatePresence>
        {modal?.type === 'invite' && (
          <InviteModal onClose={() => setModal(null)} onSuccess={handleMutationSuccess} />
        )}
        {modal?.type === 'edit' && (
          <EditModal user={modal.user} onClose={() => setModal(null)} onSuccess={handleMutationSuccess} />
        )}
        {modal?.type === 'activity' && (
          <ActivityModal user={modal.user} onClose={() => setModal(null)} />
        )}
        {modal?.type === 'delete' && (
          <DeleteConfirm user={modal.user} onClose={() => setModal(null)} onSuccess={handleMutationSuccess} />
        )}
        {modal?.type === 'resend' && (
          <InviteLinkModal
            user={modal.user}
            operationKey={modal.operationKey}
            initialResult={modal.result}
            initialStatus={modal.initialStatus}
            onClose={status => handleResendModalClose(modal.user.id, status)}
            onReleased={() => {
              clearResendRow(modal.user.id);
              setModal(null);
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
