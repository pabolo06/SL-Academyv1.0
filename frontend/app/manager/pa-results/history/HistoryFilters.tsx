'use client';

import { RotateCcw } from 'lucide-react';

export type HistoryFilterKey = 'competence_month' | 'version_type' | 'status' | 'cursor';

interface HistoryFiltersProps {
  sectorName: string;
  insurancePlanName: string;
  competence: string;
  versionType: string;
  status: string;
  onChange: (key: HistoryFilterKey, value: string) => void;
  onClear: () => void;
}

export function HistoryFilters({
  sectorName,
  insurancePlanName,
  competence,
  versionType,
  status,
  onChange,
  onClear,
}: HistoryFiltersProps) {
  const hasOptionalFilters = Boolean(competence || versionType || status);

  return (
    <section
      aria-label="Filtros do histórico"
      className="border border-slate-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#0d1c32]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-black text-slate-950 dark:text-white">Filtros da cadeia</h2>
          <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
            Setor e convênio são obrigatórios; os demais filtros ficam na URL compartilhável.
          </p>
        </div>
        <button
          type="button"
          onClick={onClear}
          disabled={!hasOptionalFilters}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5"
        >
          <RotateCcw size={14} aria-hidden="true" />
          Limpar filtros
        </button>
      </div>

      <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <ContextValue label="Setor" value={sectorName} />
        <ContextValue label="Convênio" value={insurancePlanName} />
        <label className="min-w-0 space-y-1.5 text-sm font-bold text-slate-700 dark:text-slate-300">
          <span>Competência</span>
          <input
            type="month"
            value={competence ? competence.slice(0, 7) : ''}
            onChange={(event) =>
              onChange('competence_month', event.target.value ? `${event.target.value}-01` : '')
            }
            className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-200 dark:border-white/10 dark:bg-[#041329] dark:text-white"
          />
        </label>
        <label className="min-w-0 space-y-1.5 text-sm font-bold text-slate-700 dark:text-slate-300">
          <span>Tipo de versão</span>
          <select
            value={versionType}
            onChange={(event) => onChange('version_type', event.target.value)}
            className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-200 dark:border-white/10 dark:bg-[#041329] dark:text-white"
          >
            <option value="">Todos</option>
            <option value="initial">Inicial</option>
            <option value="correction">Correção</option>
            <option value="reopen">Reabertura</option>
            <option value="void">Anulação</option>
          </select>
        </label>
        <label className="min-w-0 space-y-1.5 text-sm font-bold text-slate-700 dark:text-slate-300">
          <span>Status</span>
          <select
            value={status}
            onChange={(event) => onChange('status', event.target.value)}
            className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-200 dark:border-white/10 dark:bg-[#041329] dark:text-white"
          >
            <option value="">Todos</option>
            <option value="active">Ativo</option>
            <option value="void">Anulado</option>
          </select>
        </label>
      </div>
    </section>
  );
}

function ContextValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-1.5 text-sm">
      <span className="font-bold text-slate-700 dark:text-slate-300">{label}</span>
      <div className="min-w-0 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-black text-slate-900 dark:border-white/10 dark:bg-[#041329] dark:text-white">
        {value}
      </div>
    </div>
  );
}
