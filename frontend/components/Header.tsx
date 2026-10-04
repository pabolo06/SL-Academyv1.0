'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Bell, Settings, LogOut, MessageSquare, Check, X, Edit2, Loader2, HelpCircle, Sparkles, Database, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';
import { doubtApi } from '@/lib/api';
import { DeleteAccountDialog } from '@/components/DeleteAccountDialog';

// ─── Types ────────────────────────────────────────────────────────────────────

interface DoubtNotif {
  kind: 'doubt';
  id: string;
  doctorName: string;
  text: string;
  created_at: string;
}

interface DoubtApiItem {
  id: string;
  text?: string;
  created_at: string;
  profiles?: {
    display_name?: string;
    full_name?: string;
  };
}

type Notif = DoubtNotif;

async function fetchPendingDoubts(): Promise<DoubtApiItem[]> {
  const data: unknown = await doubtApi.getAll('pending');

  if (!Array.isArray(data)) {
    throw new Error('Invalid pending doubts response');
  }

  return data as DoubtApiItem[];
}

function timeAgo(iso: string): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return 'agora';
  if (diff < 3600) return `${Math.floor(diff / 60)}min`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

// ─── Hooks ────────────────────────────────────────────────────────────────────

function useClickOutside(ref: React.RefObject<HTMLElement | null>, handler: () => void) {
  useEffect(() => {
    const fn = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) handler();
    };
    document.addEventListener('mousedown', fn);
    return () => document.removeEventListener('mousedown', fn);
  }, [ref, handler]);
}

// ─── Notifications Dropdown ───────────────────────────────────────────────────

function NotificationsDropdown({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [notifs, setNotifs] = useState<Notif[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, onClose);

  const load = useCallback(async (showLoading = false) => {
    if (showLoading) {
      setLoading(true);
      setError(null);
    }

    try {
      const doubtsData = await fetchPendingDoubts();
      const doubts: Notif[] = doubtsData.slice(0, 8).map((d) => ({
        kind: 'doubt',
        id: d.id,
        doctorName: d.profiles?.display_name || d.profiles?.full_name || 'Médico',
        text: (d.text ?? '').slice(0, 60) + ((d.text?.length ?? 0) > 60 ? '…' : ''),
        created_at: d.created_at,
      }));

      const all = doubts.sort(
        (x, y) => new Date(y.created_at).getTime() - new Date(x.created_at).getTime()
      );
      setNotifs(all);
      setError(null);
    } catch {
      setNotifs([]);
      setError('Não foi possível carregar as dúvidas pendentes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // Poll every 60 s; replaces Supabase realtime subscription
    const interval = setInterval(load, 60_000);
    return () => clearInterval(interval);
  }, [load]);

  const handleClick = () => {
    router.push('/manager/doubts');
    onClose();
  };

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97 }}
      transition={{ duration: 0.15 }}
      className="absolute inset-x-4 sm:inset-x-auto sm:right-0 top-full mt-2 sm:w-80 bg-white dark:bg-[#0d1c32] rounded-2xl border border-gray-200 dark:border-[#00dce5]/15 shadow-2xl z-50 overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-gray-100 dark:border-[#1a3a4f] flex items-center justify-between">
        <span className="text-sm font-bold text-[#041329] dark:text-white">Notificações</span>
        <button onClick={onClose} aria-label="Fechar notificações" className="p-2 -m-2 text-[#76849f] hover:text-[#041329] dark:hover:text-white transition-colors">
          <X size={14} />
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 size={22} className="animate-spin text-[#00dce5]" />
        </div>
      ) : error ? (
        <div className="py-8 px-4 text-center">
          <Bell size={24} className="text-red-500 mx-auto mb-2 opacity-70" />
          <p className="text-sm text-[#76849f] dark:text-[#b9c7e4]">{error}</p>
          <button
            onClick={() => load(true)}
            className="mt-3 text-xs font-semibold text-[#00dce5] hover:underline"
          >
            Tentar novamente
          </button>
        </div>
      ) : notifs.length === 0 ? (
        <div className="py-10 text-center">
          <Bell size={24} className="text-[#76849f] mx-auto mb-2 opacity-40" />
          <p className="text-sm text-[#76849f] dark:text-[#b9c7e4]">Nenhuma notificação pendente</p>
        </div>
      ) : (
        <div className="max-h-80 overflow-y-auto divide-y divide-gray-100 dark:divide-[#1a3a4f]">
          {notifs.map(n => (
            <button
              key={n.kind + n.id}
              onClick={handleClick}
              className="w-full px-4 py-3 flex items-start gap-3 hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors text-left"
            >
              <div className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 bg-blue-500/10">
                <MessageSquare size={14} className="text-blue-500" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#041329] dark:text-white truncate">{n.doctorName}</span>
                  <span className="text-xs text-[#76849f] flex-shrink-0">{timeAgo(n.created_at)}</span>
                </div>
                <p className="text-xs text-[#76849f] dark:text-[#b9c7e4] mt-0.5 leading-snug">
                  {`Dúvida: "${n.text}"`}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {notifs.length > 0 && (
        <div className="px-4 py-2.5 border-t border-gray-100 dark:border-[#1a3a4f]">
          <button
            onClick={() => { router.push('/manager/doubts'); onClose(); }}
            className="text-xs font-semibold text-[#00dce5] hover:underline"
          >
            Ver todas as pendências →
          </button>
        </div>
      )}
    </motion.div>
  );
}

// ─── Settings Dropdown ────────────────────────────────────────────────────────

function SettingsDropdown({ onClose, isManager, onDeleteAccount, profile }: { onClose: () => void; isManager: boolean; onDeleteAccount: () => void; profile?: React.ReactNode }) {
  const { theme, toggle } = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, onClose);

  const openGuidance = (eventName: 'sl-academy:open-release-notes' | 'sl-academy:open-tutorial') => {
    window.dispatchEvent(new Event(eventName));
    onClose();
  };

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97 }}
      transition={{ duration: 0.15 }}
      className="absolute right-0 top-full mt-2 w-64 sm:w-52 max-w-[calc(100vw-2rem)] bg-white dark:bg-[#0d1c32] rounded-2xl border border-gray-200 dark:border-[#00dce5]/15 shadow-2xl z-50 overflow-hidden"
    >
      {profile && (
        <div className="sm:hidden px-4 py-3 border-b border-gray-100 dark:border-[#1a3a4f]">
          {profile}
        </div>
      )}
      <div className="px-4 py-3 border-b border-gray-100 dark:border-[#1a3a4f]">
        <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide">Configurações</span>
      </div>
      <div className="p-2">
        <button
          onClick={toggle}
          className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors group"
        >
          <span className="text-sm font-semibold text-[#041329] dark:text-white">
            {theme === 'dark' ? 'Modo Escuro' : 'Modo Claro'}
          </span>
          <div className={`w-10 h-5 rounded-full transition-colors relative ${theme === 'dark' ? 'bg-[#00dce5]' : 'bg-gray-300'}`}>
            <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-all ${theme === 'dark' ? 'left-5' : 'left-0.5'}`} />
          </div>
        </button>
        <button
          type="button"
          onClick={() => openGuidance('sl-academy:open-tutorial')}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors"
        >
          <HelpCircle size={16} className="text-[#00dce5]" />
          <span className="text-sm font-semibold text-[#041329] dark:text-white">Como usar</span>
        </button>
        <button
          type="button"
          onClick={() => openGuidance('sl-academy:open-release-notes')}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors"
        >
          <Sparkles size={16} className="text-[#E9C349]" />
          <span className="text-sm font-semibold text-[#041329] dark:text-white">Novidades do sistema</span>
        </button>
        {isManager && (
          <Link
            href="/admin/purge"
            onClick={onClose}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-[#f7f9fb] dark:hover:bg-[#041329]"
          >
            <Database size={16} className="text-red-500" />
            <span className="text-sm font-semibold text-[#041329] dark:text-white">Limpeza administrativa</span>
          </Link>
        )}
        <button
          type="button"
          onClick={() => { onDeleteAccount(); onClose(); }}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-red-50 dark:hover:bg-red-500/10"
        >
          <Trash2 size={16} className="text-red-500" />
          <span className="text-sm font-semibold text-red-700 dark:text-red-300">Excluir conta</span>
        </button>
      </div>
    </motion.div>
  );
}

// ─── Inline Name Editor ───────────────────────────────────────────────────────

function NameEditor({ current, onSave, onCancel }: { current: string; onSave: (v: string) => void; onCancel: () => void }) {
  const [val, setVal] = useState(current);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);

  const submit = () => { if (val.trim()) onSave(val.trim()); };

  return (
    <div className="flex items-center gap-1.5">
      <input
        ref={inputRef}
        value={val}
        onChange={e => setVal(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onCancel(); }}
        className="w-36 text-sm font-bold bg-transparent border-b-2 border-[#00dce5] text-[#041329] dark:text-white focus:outline-none"
      />
      <button onClick={submit} className="text-[#00dce5] hover:text-[#00c4cc] transition-colors"><Check size={14} /></button>
      <button onClick={onCancel} className="text-[#76849f] hover:text-[#041329] dark:hover:text-white transition-colors"><X size={14} /></button>
    </div>
  );
}

// ─── Main Header ──────────────────────────────────────────────────────────────

interface HeaderProps {
  onMenuOpen?: () => void;
}

export function Header({ onMenuOpen }: HeaderProps) {
  const pathname = usePathname();
  const { user, logout, updateDisplayName } = useAuth();
  const [showNotif, setShowNotif] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [notifCount, setNotifCount] = useState(0);
  const [notifCountError, setNotifCountError] = useState(false);

  // Count unread notifications (manager only)
  useEffect(() => {
    if (user?.role !== 'manager' || !user.hospital_id) return;

    const countPending = async () => {
      try {
        const doubts = await fetchPendingDoubts();
        setNotifCount(doubts.length);
        setNotifCountError(false);
      } catch {
        setNotifCountError(true);
      }
    };

    countPending();
    const interval = setInterval(countPending, 60_000);
    return () => clearInterval(interval);
  }, [user?.role, user?.hospital_id]);

  const getPageTitle = () => {
    if (pathname === '/dashboard') return 'Dashboard operacional';
    if (pathname === '/my-team') return 'Minha equipe';
    if (pathname === '/manager/dashboard') return 'Cockpit Gerencial';
    if (pathname.includes('/manager/cockpit')) return 'Cockpit Gerencial';
    if (pathname.includes('/manager/interventions')) return 'Intervenções Educacionais';
    if (pathname === '/manager/teams') return 'Equipes e Setores';
    if (pathname.includes('/manager/teams/')) return 'Dossiê de Equipe';
    if (pathname.includes('/manager/doctors/')) return 'Dossiê Individual';
    if (pathname.includes('/manager/rostering')) return 'Painel de Escala IA';
    if (pathname.includes('/manager/schedule')) return 'Escala Operacional';
    if (pathname.includes('/manager/shift-swaps')) return 'Trocas de Plantão';
    if (pathname.includes('/manager/tracks')) return 'Trilhas de Treinamento';
    if (pathname.includes('/manager/users')) return 'Equipe Hospitalar';
    if (pathname.includes('/manager/doubts')) return 'Central de Dúvidas';
    if (pathname.includes('/admin/purge')) return 'Limpeza administrativa';
    if (pathname.includes('/tracks')) return 'Trilhas';
    if (pathname.includes('/doubts')) return 'Dúvidas';
    if (pathname.includes('/shifts')) return 'Escala';
    return 'Visão Geral';
  };

  const displayName = user?.display_name || user?.email?.split('@')[0] || '—';
  const initials = displayName.split(' ').slice(0, 2).map((w: string) => w[0]).join('').toUpperCase().slice(0, 2);

  const handleSaveName = async (name: string) => {
    await updateDisplayName(name);
    setEditingName(false);
  };

  const profileInfo = (
    <>
      {editingName ? (
        <NameEditor
          current={displayName}
          onSave={handleSaveName}
          onCancel={() => setEditingName(false)}
        />
      ) : (
        <button
          type="button"
          className="flex max-w-full items-center gap-1.5 group sm:ml-auto"
          onClick={() => setEditingName(true)}
          title="Clique para editar seu nome de exibição"
        >
          <span className="truncate text-sm font-bold text-[#041329] dark:text-white group-hover:text-[#00dce5] transition-colors">
            {displayName}
          </span>
          <Edit2 size={11} className="text-[#76849f] sm:opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
        </button>
      )}
      <div className="text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wider">
        {user?.role === 'manager' ? 'Diretor Clínico' : 'Cirurgião'}
      </div>
    </>
  );

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/80 dark:bg-[#0d1c32]/80 backdrop-blur-xl border-b border-[#eceef0] dark:border-white/5 h-16 sm:h-24 flex items-center shadow-[0_4px_20px_-10px_rgba(4,19,41,0.05)] dark:shadow-none transition-colors duration-300">
      <div className="flex-1 px-3 sm:px-8 flex justify-between items-center gap-2 w-full min-w-0">

        {/* Left: Mobile menu + Page title */}
        <div className="flex items-center gap-1 sm:gap-6 min-w-0 flex-1">
          {onMenuOpen && (
            <button
              onClick={onMenuOpen}
              aria-label="Abrir menu"
              className="md:hidden flex-shrink-0 p-2 text-[#041329] dark:text-white hover:bg-[#f2f4f6] dark:hover:bg-white/5 rounded-xl transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="4" x2="20" y1="12" y2="12" /><line x1="4" x2="20" y1="6" y2="6" /><line x1="4" x2="20" y1="18" y2="18" /></svg>
            </button>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-lg sm:text-2xl font-black text-[#041329] dark:text-white tracking-tighter transition-colors">
              {getPageTitle()}
            </h1>
            <div className="hidden sm:flex items-center gap-2 mt-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#00dce5] animate-pulse shadow-[0_0_8px_rgba(0,220,229,0.8)]" />
              <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] tracking-widest uppercase">Sistema Operacional</span>
            </div>
          </div>
        </div>

        {/* Right: Bell + Settings + Profile */}
        <div className="flex flex-shrink-0 items-center gap-0.5 sm:gap-2">

          {/* Notification bell (manager only) — on mobile the dropdown anchors to the header */}
          {user?.role === 'manager' && (
            <div className="sm:relative">
              <button
                onClick={() => { setShowNotif(v => !v); setShowSettings(false); }}
                aria-label={notifCountError ? 'Erro ao carregar notificações' : 'Notificações'}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center text-[#041329] dark:text-white hover:bg-[#f2f4f6] dark:hover:bg-white/5 transition-colors relative"
              >
                <Bell size={19} />
                {notifCount > 0 && (
                  <span className="absolute top-2 right-2 min-w-[18px] h-[18px] bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center px-1 border-2 border-white dark:border-[#0d1c32] leading-none">
                    {notifCount > 9 ? '9+' : notifCount}
                  </span>
                )}
                {notifCountError && notifCount === 0 && (
                  <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-red-500 border-2 border-white dark:border-[#0d1c32]" />
                )}
              </button>
              <AnimatePresence>
                {showNotif && user.hospital_id && (
                  <NotificationsDropdown
                    onClose={() => setShowNotif(false)}
                  />
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Settings gear */}
          <div className="relative">
            <button
              onClick={() => { setShowSettings(v => !v); setShowNotif(false); setEditingName(false); }}
              aria-label="Configurações"
              className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full text-[#041329] transition-colors hover:bg-[#f2f4f6] dark:text-white dark:hover:bg-white/5"
            >
              <Settings size={19} />
            </button>
            <AnimatePresence>
              {showSettings && (
                <SettingsDropdown
                  onClose={() => setShowSettings(false)}
                  isManager={user?.role === 'manager'}
                  onDeleteAccount={() => setShowDeleteAccount(true)}
                  profile={profileInfo}
                />
              )}
            </AnimatePresence>
          </div>

          <div className="w-px h-7 bg-[#eceef0] dark:bg-white/10 hidden sm:block mx-1" />

          {/* User Profile */}
          <div className="flex items-center gap-1 sm:gap-3">
            <div className="text-right hidden sm:block">
              {profileInfo}
            </div>

            <div className="hidden sm:flex w-11 h-11 rounded-full bg-[#0d1c32] dark:bg-white text-white dark:text-[#041329] items-center justify-center shadow-[0_10px_20px_-5px_rgba(4,19,41,0.2)] font-black text-sm flex-shrink-0">
              {initials}
            </div>

            <button
              onClick={logout}
              aria-label="Sair"
              className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center rounded-full bg-[#f2f4f6] dark:bg-white/5 text-[#76849f] dark:text-[#b9c7e4] hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-500 dark:hover:text-red-400 transition-all group"
            >
              <LogOut size={18} className="group-hover:-translate-x-0.5 transition-transform" />
            </button>
          </div>
        </div>

      </div>
      </header>
      <DeleteAccountDialog open={showDeleteAccount} onClose={() => setShowDeleteAccount(false)} />
    </>
  );
}
