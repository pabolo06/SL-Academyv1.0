'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search, Edit2, Trash2, UserPlus, X, Check, Star,
  ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Activity,
  AlertCircle, Loader2, Copy, CheckCircle2, Link2, UsersRound,
} from 'lucide-react';
import type { CreateUserRequest, HospitalTeamListItem, PrimaryTeamRef, User } from '@/types';
import { ApiError, teamsApi, userApi } from '@/lib/api';
import { API_URL } from '@/lib/config';

// â”€â”€â”€ Helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const roleLabel = (role: string) =>
  role === 'admin' ? 'Admin' : role === 'manager' ? 'Gestor' : 'MÃ©dico';
const roleBadge = (role: string) =>
  role === 'admin'
    ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'
    : role === 'manager'
    ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300'
    : 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300';

const initials = (name: string) =>
  name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const makeIdempotencyKey = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// â”€â”€â”€ Invite Modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function InviteModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [form, setForm] = useState<CreateUserRequest>({ email: '', full_name: '', role: 'doctor' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [inviteLink, setInviteLink] = useState<string>('');
  const [inviteEmail, setInviteEmail] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.email || !form.full_name) { setError('Preencha todos os campos obrigatÃ³rios.'); return; }
    setLoading(true);
    setError('');
    try {
      const result = await userApi.invite(form);
      onSuccess();
      if (result.invite_link) {
        setInviteLink(result.invite_link);
        setInviteEmail(result.email);
      } else {
        onClose();
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao convidar utilizador.'));
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback if clipboard API blocked (insecure context, iframe, etc.)
      const ta = document.createElement('textarea');
      ta.value = inviteLink;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* noop */ }
      document.body.removeChild(ta);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 w-full max-w-md border border-transparent dark:border-[#00dce5]/20 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-black text-[#041329] dark:text-white">
            {inviteLink ? 'Convite Gerado' : 'Convidar profissional'}
          </h3>
          <button onClick={onClose} className="text-[#76849f] hover:text-[#041329] dark:hover:text-white transition-colors">
            <X size={20} />
          </button>
        </div>

        {inviteLink ? (
          <div className="space-y-5">
            <div className="flex items-start gap-3 p-4 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-xl">
              <CheckCircle2 size={18} className="text-emerald-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">Convite criado para {inviteEmail}</p>
                <p className="text-xs text-emerald-700/80 dark:text-emerald-400 mt-1">
                  Copie o link abaixo e envie ao profissional. Ao acessar, ele poderÃ¡ definir uma senha e entrar na plataforma.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-2">
                <Link2 size={12} className="inline mr-1" />
                Link de Convite
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={inviteLink}
                  readOnly
                  onFocus={(e) => e.target.select()}
                  className="flex-1 px-3 py-2.5 rounded-xl border border-gray-200 dark:border-[#1a3a4f] bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#00dce5] truncate"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
                    copied
                      ? 'bg-emerald-500 text-white'
                      : 'bg-[#00dce5] text-[#041329] hover:bg-[#00c4cc]'
                  }`}
                >
                  {copied ? <CheckCircle2 size={14} /> : <Copy size={14} />}
                  {copied ? 'Copiado' : 'Copiar'}
                </button>
              </div>
              <p className="text-[10px] text-[#76849f] dark:text-[#b9c7e4] mt-2 leading-relaxed">
                Este link expira em 24h. Compartilhe via WhatsApp, email pessoal ou outro canal.
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full py-3 rounded-xl bg-[#00dce5] text-[#041329] text-sm font-bold hover:bg-[#00c4cc] transition-colors"
            >
              Concluir
            </button>
          </div>
        ) : (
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
              placeholder="Dr. JoÃ£o Silva"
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
            SerÃ¡ gerado um link de convite para vocÃª copiar e enviar ao profissional (WhatsApp, e-mail pessoal, etc).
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
              {loading ? 'Convidando...' : 'Gerar link de convite'}
            </button>
          </div>
        </form>
        )}
      </motion.div>
    </div>
  );
}

// â”€â”€â”€ Edit Modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function EditModal({ user, onClose, onSuccess }: { user: User; onClose: () => void; onSuccess: () => void }) {
  const [role, setRole] = useState<User['role']>(user.role);
  const [isFocal, setIsFocal] = useState(user.is_focal_point);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async () => {
    setLoading(true);
    setError('');
    try {
      await userApi.update(user.id, { role, is_focal_point: isFocal });
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao atualizar utilizador.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 w-full max-w-md border border-transparent dark:border-[#00dce5]/20 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-black text-[#041329] dark:text-white">Editar profissional</h3>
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
              <p className="text-xs text-[#76849f] dark:text-[#b9c7e4]">{user.email ?? 'Email nÃ£o informado'}</p>
            </div>
          </div>

          {/* Role */}
          <div>
            <label className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-2">
              Papel
            </label>
            <div className="grid grid-cols-3 gap-3">
              {(['doctor', 'manager', 'admin'] as const).map(r => (
                <button
                  key={r}
                  onClick={() => setRole(r)}
                  className={`py-3 rounded-xl text-sm font-semibold border transition-all ${
                    role === r
                      ? 'border-[#00dce5] bg-[#00dce5]/10 text-[#00dce5]'
                      : 'border-gray-200 dark:border-[#1a3a4f] text-[#76849f] dark:text-[#b9c7e4] hover:border-[#00dce5]/50'
                  }`}
                >
                  {roleLabel(r)}
                </button>
              ))}
            </div>
          </div>

          {/* Focal point toggle */}
          <div className="flex items-center justify-between p-4 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl">
            <div>
              <p className="text-sm font-semibold text-[#041329] dark:text-white">Ponto Focal</p>
              <p className="text-xs text-[#76849f] dark:text-[#b9c7e4] mt-0.5">
                Acesso de supervisÃ£o a todas as trilhas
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
              onClick={handleSave}
              disabled={loading}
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

// â”€â”€â”€ Activity Modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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
    { label: 'DÃºvidas enviadas', value: stats?.doubts ?? 0 },
    { label: 'Testes realizados', value: stats?.testAttempts ?? 0 },
    { label: 'Tarefas ML', value: stats?.mlTasks ?? 0 },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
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

// â”€â”€â”€ Delete Confirm â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 w-full max-w-sm border border-transparent dark:border-red-500/20 shadow-2xl"
      >
        <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center mx-auto mb-4">
          <Trash2 size={22} className="text-red-500" />
        </div>
        <h3 className="text-lg font-black text-[#041329] dark:text-white text-center mb-2">Remover profissional?</h3>
        <p className="text-sm text-[#76849f] dark:text-[#b9c7e4] text-center mb-6">
          <span className="font-semibold text-[#041329] dark:text-white">{user.full_name}</span> perderÃ¡ acesso Ã  plataforma. Esta aÃ§Ã£o pode ser revertida pelo suporte.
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

// â”€â”€â”€ Doctor Team Assignment â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface DoctorTeamAssignmentControlProps {
  user: User;
  teams: HospitalTeamListItem[];
  loading: boolean;
  onChanged: (userId: string, primaryTeam: PrimaryTeamRef | null) => void;
  onTeamsChanged: () => void;
}

function assignmentErrorMessage(error: unknown): string {
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return 'NÃ£o foi possÃ­vel alterar o vÃ­nculo. A equipe ou mÃ©dico nÃ£o existe neste hospital.';
  }

  return getErrorMessage(error, 'NÃ£o foi possÃ­vel alterar a equipe principal.');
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

  const activeTeams = useMemo(() => teams.filter(team => team.is_active), [teams]);
  const currentInactiveTeam = useMemo(
    () =>
      user.primary_team
        ? teams.find(team => team.id === user.primary_team?.id && !team.is_active)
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
          user.id,
          makeIdempotencyKey('doctor-team-assignment')
        );
        const nextTeam = teams.find(team => team.id === nextTeamId);
        onChanged(user.id, nextTeam ? { id: nextTeam.id, name: nextTeam.name } : null);
      } else if (previousTeamId) {
        await teamsApi.removeDoctor(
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
    <div className="min-w-[220px]">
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
          {user.primary_team?.name ?? 'Sem vÃ­nculo de equipe'}
        </p>
      )}
    </div>
  );
}

// â”€â”€â”€ Main Table â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

type SortField = 'full_name' | 'role' | 'created_at';
type Modal = { type: 'invite' } | { type: 'edit'; user: User } | { type: 'activity'; user: User } | { type: 'delete'; user: User };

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
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [sortField, setSortField] = useState<SortField>('created_at');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<Modal | null>(null);
  const PER_PAGE = 10;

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

  const filtered = useMemo(() => {
    let list = [...users];
    if (roleFilter !== 'all') list = list.filter(u => u.role === roleFilter);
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
  }, [users, roleFilter, search, sortField, sortAsc]);
  const hasActiveFilters =
    search.trim().length > 0 || roleFilter !== 'all' || selectedTeamId !== 'all';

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
          <h3 className="text-2xl font-black text-[#041329] dark:text-white tracking-tight">Equipe Hospitalar</h3>
          <button
            onClick={() => setModal({ type: 'invite' })}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#00dce5] text-[#041329] text-sm font-bold rounded-xl hover:bg-[#00c4cc] transition-colors"
          >
            <UserPlus size={16} />
            Convidar profissional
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
            <option value="all">Todos os papÃ©is</option>
            <option value="doctor">MÃ©dicos</option>
            <option value="manager">Gestores</option>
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
                {team.is_active ? '' : ' (inativa)'}
              </option>
            ))}
          </select>
        </div>

        <p className="text-xs text-[#76849f] dark:text-[#b9c7e4] mb-5">
          {filtered.length} profissional{filtered.length !== 1 ? 'is' : ''} encontrado{filtered.length !== 1 ? 's' : ''}
        </p>

        {/* Error */}
        {error && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 mb-5 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl">
            <div className="flex items-center gap-2 flex-1">
              <AlertCircle size={16} className="text-red-500 flex-shrink-0" />
              <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
            </div>
            <button
              type="button"
              onClick={load}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white dark:bg-[#041329] border border-red-200 dark:border-red-800 text-xs font-bold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
            >
              <Loader2 size={14} className={loading ? 'animate-spin' : ''} />
              Tentar novamente
            </button>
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
              {hasActiveFilters ? (
                <Search size={26} className="text-[#76849f]" />
              ) : (
                <UserPlus size={26} className="text-[#76849f]" />
              )}
            </div>
            <p className="font-semibold text-[#041329] dark:text-white">
              {hasActiveFilters ? 'Nenhum profissional encontrado' : 'Nenhum profissional cadastrado'}
            </p>
            <p className="text-sm text-[#76849f] dark:text-[#b9c7e4] mt-1">
              {hasActiveFilters
                ? 'Ajuste os filtros para revisar a equipe hospitalar'
                : 'Convide o primeiro profissional para iniciar a equipe'}
            </p>
            {!hasActiveFilters && (
              <button
                onClick={() => setModal({ type: 'invite' })}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 bg-[#00dce5] text-[#041329] text-sm font-bold rounded-xl hover:bg-[#00c4cc] transition-colors"
              >
                <UserPlus size={16} />
                Convidar profissional
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-gray-100 dark:border-[#1a3a4f]">
            <table className="w-full">
              <thead className="bg-[#f7f9fb] dark:bg-[#0a1622]">
                <tr>
                  <th
                    onClick={() => handleSort('full_name')}
                    className="px-3 sm:px-5 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide cursor-pointer hover:text-[#00dce5] transition-colors"
                  >
                    Profissional <SortIcon field="full_name" />
                  </th>
                  <th className="hidden sm:table-cell px-5 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    Email
                  </th>
                  <th
                    onClick={() => handleSort('role')}
                    className="px-3 sm:px-5 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide cursor-pointer hover:text-[#00dce5] transition-colors"
                  >
                    Papel <SortIcon field="role" />
                  </th>
                  <th className="hidden md:table-cell px-5 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    Ponto Focal
                  </th>
                  <th
                    onClick={() => handleSort('created_at')}
                    className="hidden md:table-cell px-5 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide cursor-pointer hover:text-[#00dce5] transition-colors"
                  >
                    Membro desde <SortIcon field="created_at" />
                  </th>
                  <th className="px-5 py-3.5 text-left text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    Equipe principal
                  </th>
                  <th className="px-5 py-3.5 text-right text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">
                    AÃ§Ãµes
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
                    className="border-t border-gray-100 dark:border-[#1a3a4f] hover:bg-[#f7f9fb] dark:hover:bg-[#0a1622] transition-colors"
                  >
                    {/* Name */}
                    <td className="px-3 sm:px-5 py-3 sm:py-4">
                      <div className="flex items-center gap-2 sm:gap-3">
                        <div className="w-8 h-8 rounded-full bg-[#00dce5]/15 flex items-center justify-center text-[#00dce5] text-xs font-bold flex-shrink-0">
                          {initials(u.full_name)}
                        </div>
                        <div className="min-w-0">
                          <span className="block truncate font-semibold text-sm text-[#041329] dark:text-white">{u.full_name}</span>
                        </div>
                      </div>
                    </td>
                    {/* Email */}
                    <td className="hidden sm:table-cell px-5 py-4 text-sm text-[#76849f] dark:text-[#b9c7e4]">{u.email ?? '-'}</td>
                    {/* Role */}
                    <td className="px-3 sm:px-5 py-4">
                      <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold ${roleBadge(u.role)}`}>
                        {roleLabel(u.role)}
                      </span>
                    </td>
                    {/* Focal */}
                    <td className="hidden md:table-cell px-5 py-4">
                      {u.is_focal_point
                        ? <Star size={16} className="text-amber-400 fill-amber-400" />
                        : <span className="text-[#76849f] dark:text-[#1a3a4f] text-lg">â€”</span>}
                    </td>
                    {/* Date */}
                    <td className="hidden md:table-cell px-5 py-4 text-sm text-[#76849f] dark:text-[#b9c7e4]">{fmtDate(u.created_at)}</td>
                    {/* Team */}
                    <td className="px-5 py-4">
                      {u.role === 'doctor' ? (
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
                          NÃ£o aplicÃ¡vel
                        </span>
                      )}
                    </td>
                    {/* Actions */}
                    <td className="px-2 sm:px-5 py-3 sm:py-4">
                      <div className="flex items-center justify-end gap-1.5">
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
            <p className="text-xs text-[#76849f] dark:text-[#b9c7e4]">PÃ¡gina {page} de {totalPages}</p>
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
      </AnimatePresence>
    </>
  );
}
