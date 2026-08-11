'use client';

import type { PAVersion } from '@/types';
import { PA_COUNTER_FIELDS, formatDate, formatMonth, formatPAValue, sanitizeCreatedByName, versionTypeLabel } from './VersionChainTable';

export function VersionReadOnlyDetail({ version }: { version: PAVersion }) {
  return (
    <section aria-label={`Detalhes da versão ${version.versionId}`} className="border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-white/10">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-cyan-700 dark:text-cyan-300">Consulta somente leitura</p>
          <h2 className="mt-2 text-lg font-black text-slate-950 dark:text-white">Detalhes da versão</h2>
          <p className="mt-1 break-all font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">{version.versionId}</p>
        </div>
        <span className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 dark:border-white/10 dark:text-slate-200">{versionTypeLabel(version.versionType)} · {version.status === 'void' ? 'Anulado' : 'Ativo'}</span>
      </div>

      <dl className="mt-4 grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <DetailItem label="Competência" value={formatMonth(version.competenceMonth)} />
        <DetailItem label="previous_version_id" value={version.previousVersionId ?? '—'} mono />
        <DetailItem label="created_by" value={version.createdBy} mono />
        <DetailItem label="created_at" value={formatDate(version.createdAt)} />
        <DetailItem label="created_by_name" value={sanitizeCreatedByName(version.createdByName, version.createdBy)} />
        <DetailItem label="Motivo" value={version.reason ?? 'Sem justificativa registrada'} />
      </dl>

      <div className="mt-5">
        <h3 className="text-sm font-black text-slate-950 dark:text-white">Seis contadores registrados</h3>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {PA_COUNTER_FIELDS.map(([key, label]) => <DetailItem key={label} label={label} value={formatPAValue(version[key])} />)}
        </dl>
      </div>

      <div className="mt-5 border-t border-slate-200 pt-5 dark:border-white/10">
        <h3 className="text-sm font-black text-slate-950 dark:text-white">Campos alterados</h3>
        {version.changedFields.length === 0 ? (
          <p className="mt-2 text-sm font-semibold text-slate-500 dark:text-slate-400">Nenhuma alteração comparável nesta versão.</p>
        ) : (
          <div className="mt-3 max-w-full overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-white/10 dark:text-slate-400">
                <tr><th scope="col" className="px-3 py-2">Campo</th><th scope="col" className="px-3 py-2">Valor anterior</th><th scope="col" className="px-3 py-2">Novo valor</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {version.changedFields.map((field) => <tr key={field.field}><td className="px-3 py-3 font-black text-slate-900 dark:text-white">{fieldLabel(field.field)}</td><td className="px-3 py-3 font-semibold text-slate-600 dark:text-slate-300">{formatPAValue(field.previousValue)}</td><td className="px-3 py-3 font-black text-slate-900 dark:text-white">{formatPAValue(field.newValue)}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

function DetailItem({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div className="min-w-0"><dt className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</dt><dd className={`mt-1 break-words text-sm font-black text-slate-900 dark:text-white ${mono ? 'font-mono text-xs' : ''}`}>{value}</dd></div>;
}

function fieldLabel(field: string): string {
  const known = PA_COUNTER_FIELDS.find(([, label]) => label === field);
  if (known) return known[1];
  return field.replace(/_/g, ' ');
}
