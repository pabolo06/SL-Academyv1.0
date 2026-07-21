'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Loader2, Save, X } from 'lucide-react';
import { makeIdempotencyKey, useInterventions } from '@/lib/hooks/useManagerData';
import type {
  EducationalIntervention,
  InterventionCreate,
  InterventionStatus,
  InterventionUpdate,
} from '@/types';

type InterventionDraft = Partial<InterventionCreate> & {
  id?: string;
  status?: InterventionStatus;
  resultNote?: string | null;
};

interface InterventionDrawerProps {
  isOpen: boolean;
  mode?: 'create' | 'update';
  title: string;
  draft: InterventionDraft | null;
  onClose: () => void;
  onSaved?: (intervention: EducationalIntervention) => void;
  allowDueDate?: boolean;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Não foi possível salvar a intervenção.';
}

export function InterventionDrawer({
  isOpen,
  mode = 'create',
  title,
  draft,
  onClose,
  onSaved,
  allowDueDate = true,
}: InterventionDrawerProps) {
  const { createIntervention, updateIntervention } = useInterventions({});
  const [form, setForm] = useState({
    title: '',
    description: '',
    dueDate: '',
    status: 'open' as InterventionStatus,
    resultNote: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!draft || !isOpen) return;
    setForm({
      title: draft.title ?? '',
      description: draft.description ?? '',
      dueDate: draft.dueDate ?? '',
      status: draft.status ?? 'open',
      resultNote: draft.resultNote ?? '',
    });
    setError(null);
  }, [draft, isOpen]);

  const canSubmit = useMemo(() => {
    if (!draft) return false;
    if (!form.title.trim()) return false;
    if (mode === 'create' && !draft.teamId) return false;
    if (form.status === 'completed' && !form.resultNote.trim()) return false;
    return !isSubmitting;
  }, [draft, form.resultNote, form.status, form.title, isSubmitting, mode]);

  if (!isOpen || !draft) return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !canSubmit) return;

    setIsSubmitting(true);
    setError(null);

    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        ...(allowDueDate ? { dueDate: form.dueDate || undefined } : {}),
        status: form.status,
        resultNote: form.resultNote.trim() || undefined,
      };

      const saved =
        mode === 'update' && draft.id
          ? await updateIntervention(
              draft.id,
              payload satisfies InterventionUpdate,
              makeIdempotencyKey('intervention-update')
            )
          : await createIntervention(
              {
                teamId: draft.teamId ?? '',
                doctorId: draft.doctorId,
                trackId: draft.trackId,
                doubtId: draft.doubtId,
                originType: draft.originType,
                originFactor: draft.originFactor,
                title: payload.title,
                description: payload.description,
                ...(allowDueDate ? { dueDate: payload.dueDate } : {}),
                responsibleId: draft.responsibleId,
              },
              makeIdempotencyKey('intervention-create')
            );

      onSaved?.(saved);
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="intervention-drawer-title">
      <button
        type="button"
        className="absolute inset-0 cursor-default bg-slate-950/40"
        aria-label="Fechar intervenção"
        onClick={onClose}
      />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-xl flex-col bg-white shadow-2xl dark:bg-[#0d1c32]">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.24em] text-indigo-600 dark:text-[#E9C349]">
              {mode === 'update' ? 'Editar intervenção' : 'Rascunho revisável'}
            </p>
            <h2 id="intervention-drawer-title" className="mt-1 text-xl font-black text-slate-950 dark:text-white">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-y-auto">
          <div className="flex-1 space-y-4 px-5 py-5">
            <label className="block space-y-1 text-sm">
              <span className="font-bold text-slate-700 dark:text-slate-200">Título</span>
              <input
                value={form.title}
                onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                required
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="font-bold text-slate-700 dark:text-slate-200">Descrição</span>
              <textarea
                value={form.description}
                onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                rows={6}
                className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-sm">
                <span className="font-bold text-slate-700 dark:text-slate-200">Status</span>
                <select
                  value={form.status}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      status: event.target.value as InterventionStatus,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
                >
                  <option value="open">Aberta</option>
                  <option value="in_progress">Em andamento</option>
                  <option value="completed">Concluída</option>
                  <option value="cancelled">Cancelada</option>
                </select>
              </label>
              {allowDueDate && (
                <label className="block space-y-1 text-sm">
                  <span className="font-bold text-slate-700 dark:text-slate-200">Prazo</span>
                  <input
                    type="date"
                    value={form.dueDate}
                    onChange={(event) => setForm((current) => ({ ...current, dueDate: event.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
                  />
                </label>
              )}
            </div>

            <label className="block space-y-1 text-sm">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                Resultado {form.status === 'completed' ? '(obrigatório ao concluir)' : ''}
              </span>
              <textarea
                value={form.resultNote}
                onChange={(event) => setForm((current) => ({ ...current, resultNote: event.target.value }))}
                rows={4}
                className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
              />
            </label>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200" role="alert">
                {error}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4 dark:border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-black text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 dark:bg-[#E9C349] dark:text-[#041329]"
            >
              {isSubmitting ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />}
              {mode === 'update' ? 'Salvar' : 'Criar intervenção'}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
