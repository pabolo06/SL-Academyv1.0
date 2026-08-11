'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { DashboardLayout } from '@/components/DashboardLayout';
import { DoubtCard } from '@/components/DoubtCard';
import { DoubtForm } from '@/components/DoubtForm';
import { doubtApi, lessonApi } from '@/lib/api';
import { Doubt, Lesson } from '@/types';
import {
  MessageSquare, Plus, X, Clock, CheckCircle2, Layers, AlertCircle,
} from 'lucide-react';

type StatusFilter = 'all' | 'pending' | 'answered';

function SkeletonCard() {
  return (
    <div className="bg-white dark:bg-[#0d1c32] rounded-3xl p-7 border border-gray-100 dark:border-white/5 space-y-4 animate-pulse">
      <div className="flex justify-between">
        <div className="h-6 w-28 bg-gray-200 dark:bg-[#1a3a4f] rounded-full" />
        <div className="h-4 w-24 bg-gray-200 dark:bg-[#1a3a4f] rounded" />
      </div>
      <div className="space-y-2">
        <div className="h-4 w-full bg-gray-200 dark:bg-[#1a3a4f] rounded" />
        <div className="h-4 w-3/4 bg-gray-200 dark:bg-[#1a3a4f] rounded" />
      </div>
    </div>
  );
}

export default function DoubtsPage() {
  const [doubts, setDoubts] = useState<Doubt[]>([]);
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedLesson, setSelectedLesson] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const fetchDoubts = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const data = await doubtApi.getAll(
        statusFilter === 'all' ? undefined : statusFilter,
        selectedLesson || undefined,
      );
      setDoubts(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar dúvidas');
    } finally {
      setIsLoading(false);
    }
  }, [selectedLesson, statusFilter]);

  useEffect(() => {
    lessonApi.getAll().then(setLessons).catch(() => {});
  }, []);

  useEffect(() => { void fetchDoubts(); }, [fetchDoubts]);

  const total = doubts.length;
  const pending = doubts.filter(d => d.status === 'pending').length;
  const answered = doubts.filter(d => d.status === 'answered').length;

  const statusTabs: { key: StatusFilter; label: string; icon: React.ReactNode; count: number }[] = [
    { key: 'all', label: 'Todas', icon: <Layers size={14} />, count: total },
    { key: 'pending', label: 'Pendentes', icon: <Clock size={14} />, count: pending },
    { key: 'answered', label: 'Respondidas', icon: <CheckCircle2 size={14} />, count: answered },
  ];

  return (
    <DashboardLayout>
      <div className="max-w-3xl mx-auto space-y-6 pb-24">

        {/* ── Page Header ── */}
        <motion.div
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
        >
          <div className="flex items-center gap-3 mb-3">
            <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
            <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest">
              Dúvidas
            </span>
          </div>

          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-4xl font-black text-[#041329] dark:text-white tracking-tighter">
                Minhas <span className="text-[#00dce5]">Dúvidas.</span>
              </h1>
              <p className="text-sm font-semibold text-[#76849f] dark:text-[#b9c7e4] mt-1">
                Envie e acompanhe suas dúvidas sobre as aulas
              </p>
            </div>

            <button
              onClick={() => setShowForm(v => !v)}
              className={`flex-shrink-0 inline-flex items-center gap-2 px-5 py-3 rounded-2xl text-sm font-bold transition-all ${
                showForm
                  ? 'bg-[#f7f9fb] dark:bg-[#0d1c32] text-[#76849f] border border-gray-200 dark:border-[#1a3a4f]'
                  : 'bg-[#00dce5] text-[#041329] hover:bg-[#00c4cc] shadow-[0_8px_20px_-6px_rgba(0,220,229,0.4)]'
              }`}
            >
              {showForm ? <><X size={16} /> Cancelar</> : <><Plus size={16} /> Nova Dúvida</>}
            </button>
          </div>
        </motion.div>

        {/* ── Stats ── */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.05 }}
          className="grid grid-cols-3 gap-3"
        >
          {[
            { label: 'Total', value: total, color: 'text-[#041329] dark:text-white' },
            { label: 'Pendentes', value: pending, color: 'text-amber-500' },
            { label: 'Respondidas', value: answered, color: 'text-emerald-500' },
          ].map(({ label, value, color }) => (
            <div key={label} className="bg-white dark:bg-[#0d1c32] rounded-2xl p-5 text-center border border-transparent dark:border-[#00dce5]/10">
              <div className={`text-2xl font-black tabular-nums ${color}`}>{isLoading ? '—' : value}</div>
              <div className="text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4] mt-0.5">{label}</div>
            </div>
          ))}
        </motion.div>

        {/* ── Nova Dúvida Form ── */}
        <AnimatePresence>
          {showForm && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.3 }}
              className="overflow-hidden"
            >
              <div className="bg-white dark:bg-[#0d1c32] rounded-3xl border border-transparent dark:border-[#00dce5]/15 p-8">
                <h2 className="text-lg font-black text-[#041329] dark:text-white mb-6 tracking-tight">
                  Enviar Nova Dúvida
                </h2>

                {/* Lesson selector */}
                <div className="mb-5">
                  <label className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-2">
                    Aula relacionada
                  </label>
                  <select
                    value={selectedLesson}
                    onChange={e => setSelectedLesson(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-[#1a3a4f] bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-[#00dce5] transition-all appearance-none"
                  >
                    <option value="">Selecione uma aula…</option>
                    {lessons.map(l => (
                      <option key={l.id} value={l.id}>{l.title}</option>
                    ))}
                  </select>
                </div>

                {selectedLesson ? (
                  <DoubtForm lessonId={selectedLesson} onSuccess={() => { setShowForm(false); fetchDoubts(); }} />
                ) : (
                  <p className="text-sm text-[#76849f] dark:text-[#b9c7e4] text-center py-4">
                    Selecione uma aula para continuar
                  </p>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Filters ── */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.1 }}
          className="bg-white dark:bg-[#0d1c32] rounded-2xl p-4 border border-transparent dark:border-[#00dce5]/10 flex flex-col sm:flex-row gap-3 items-start sm:items-center"
        >
          {/* Status tabs */}
          <div className="flex gap-1.5 flex-wrap">
            {statusTabs.map(tab => (
              <button
                key={tab.key}
                onClick={() => setStatusFilter(tab.key)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                  statusFilter === tab.key
                    ? 'bg-[#00dce5] text-[#041329]'
                    : 'text-[#76849f] dark:text-[#b9c7e4] hover:bg-[#f7f9fb] dark:hover:bg-[#041329]'
                }`}
              >
                {tab.icon}
                {tab.label}
                {statusFilter === tab.key && (
                  <span className="bg-[#041329]/20 rounded-md px-1.5 py-0.5 text-[10px]">{tab.count}</span>
                )}
              </button>
            ))}
          </div>

          {/* Lesson filter */}
          {lessons.length > 0 && (
            <div className="sm:ml-auto flex items-center gap-2 min-w-0">
              <select
                value={selectedLesson}
                onChange={e => setSelectedLesson(e.target.value)}
                className="pl-3 pr-8 py-2 text-xs font-semibold border border-gray-200 dark:border-[#1a3a4f] rounded-xl bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00dce5] transition-all appearance-none max-w-[180px] truncate"
              >
                <option value="">Todas as aulas</option>
                {lessons.map(l => (
                  <option key={l.id} value={l.id}>{l.title}</option>
                ))}
              </select>
            </div>
          )}
        </motion.div>

        {/* ── Error ── */}
        {error && (
          <div className="flex items-center gap-3 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-2xl">
            <AlertCircle size={18} className="text-red-500 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
              <button onClick={fetchDoubts} className="text-xs text-red-500 hover:underline mt-0.5">
                Tentar novamente
              </button>
            </div>
          </div>
        )}

        {/* ── Content ── */}
        <AnimatePresence mode="wait">
          {isLoading ? (
            <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
              {[1, 2, 3].map(i => <SkeletonCard key={i} />)}
            </motion.div>
          ) : doubts.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="bg-white dark:bg-[#0d1c32] rounded-3xl p-16 text-center border border-transparent dark:border-[#00dce5]/10"
            >
              <div className="w-16 h-16 rounded-2xl bg-[#00dce5]/10 flex items-center justify-center mx-auto mb-5">
                <MessageSquare size={28} className="text-[#00dce5]" />
              </div>
              <h3 className="text-lg font-black text-[#041329] dark:text-white mb-2 tracking-tight">
                Nenhuma dúvida encontrada
              </h3>
              <p className="text-sm text-[#76849f] dark:text-[#b9c7e4] mb-6">
                {statusFilter === 'all'
                  ? 'Envie sua primeira dúvida sobre qualquer aula das trilhas'
                  : `Não há dúvidas ${statusFilter === 'pending' ? 'pendentes' : 'respondidas'} no momento`}
              </p>
              {statusFilter === 'all' && (
                <button
                  onClick={() => setShowForm(true)}
                  className="inline-flex items-center gap-2 px-5 py-3 bg-[#00dce5] text-[#041329] text-sm font-bold rounded-2xl hover:bg-[#00c4cc] transition-colors"
                >
                  <Plus size={16} />
                  Criar Primeira Dúvida
                </button>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="list"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-4"
            >
              {doubts.map((doubt, i) => (
                <motion.div
                  key={doubt.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.05 }}
                >
                  <DoubtCard doubt={doubt} onUpdate={fetchDoubts} />
                </motion.div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

      </div>
    </DashboardLayout>
  );
}
