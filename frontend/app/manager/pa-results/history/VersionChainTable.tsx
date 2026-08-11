'use client';

import { ChevronRight, Eye } from 'lucide-react';
import type { PACountersNullable, PAVersion } from '@/types';

export const PA_COUNTER_FIELDS: ReadonlyArray<[keyof PACountersNullable, string]> = [
  ['paVisits', 'pa_visits'],
  ['paOriginatedAdmissions', 'pa_originated_admissions'],
  ['wardOriginatedRequests', 'ward_originated_requests'],
  ['wardDenials', 'ward_denials'],
  ['icuOriginatedRequests', 'icu_originated_requests'],
  ['icuAsWardCases', 'icu_as_ward_cases'],
];

interface VersionChainTableProps {
  versions: PAVersion[];
  selectedVersionId: string | null;
  onSelect: (versionId: string) => void;
}

export function VersionChainTable({ versions, selectedVersionId, onSelect }: VersionChainTableProps) {
  return (
    <section className="min-w-0 border border-slate-200 bg-white dark:border-white/10 dark:bg-[#0d1c32]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-5 dark:border-white/10">
        <div>
          <h2 className="text-base font-black text-slate-950 dark:text-white">Cadeia de versões</h2>
          <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
            Mais recente primeiro. Todas as versões, inclusive anuladas, permanecem visíveis.
          </p>
        </div>
        <span className="text-xs font-black text-slate-500 dark:text-slate-400">{versions.length} versões</span>
      </div>

      <div data-testid="version-chain-scroll" className="max-w-full overflow-x-auto">
        <table data-testid="version-chain-table" className="w-full min-w-[1500px] text-left text-xs">
          <caption className="sr-only">Histórico de versões do contexto selecionado</caption>
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-[#041329] dark:text-slate-400">
            <tr>
              <TableHeader>version_id</TableHeader>
              <TableHeader>previous_version_id</TableHeader>
              <TableHeader>Competência</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>version_type</TableHeader>
              {PA_COUNTER_FIELDS.map(([, label]) => <TableHeader key={label}>{label}</TableHeader>)}
              <TableHeader>Motivo</TableHeader>
              <TableHeader>created_by</TableHeader>
              <TableHeader>created_by_name</TableHeader>
              <TableHeader>created_at</TableHeader>
              <TableHeader>Ação</TableHeader>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {versions.map((version) => {
              const selected = version.versionId === selectedVersionId;
              return (
                <tr key={version.versionId} className={selected ? 'bg-cyan-50/70 dark:bg-cyan-950/20' : undefined}>
                  <TableCell className="font-mono font-bold text-slate-900 dark:text-white">{version.versionId}</TableCell>
                  <TableCell className="font-mono font-semibold text-slate-500">{version.previousVersionId ?? '—'}</TableCell>
                  <TableCell className="whitespace-nowrap font-black text-slate-900 dark:text-white">{formatMonth(version.competenceMonth)}</TableCell>
                  <TableCell><StatusBadge status={version.status} /></TableCell>
                  <TableCell className="font-bold">{versionTypeLabel(version.versionType)}</TableCell>
                  {PA_COUNTER_FIELDS.map(([key, label]) => <TableCell key={label} className="font-semibold">{formatPAValue(version[key])}</TableCell>)}
                  <TableCell className="max-w-[220px] whitespace-normal font-semibold">{version.reason ?? '—'}</TableCell>
                  <TableCell className="font-mono text-[11px] font-semibold text-slate-500">{version.createdBy}</TableCell>
                  <TableCell className="max-w-[180px] whitespace-normal font-black text-slate-900 dark:text-white">{sanitizeCreatedByName(version.createdByName, version.createdBy)}</TableCell>
                  <TableCell className="whitespace-nowrap font-semibold text-slate-500">{formatDate(version.createdAt)}</TableCell>
                  <TableCell>
                    <button
                      type="button"
                      aria-label={`Ver detalhes da versão ${version.versionId}`}
                      aria-pressed={selected}
                      onClick={() => onSelect(version.versionId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 font-black text-slate-700 transition hover:border-cyan-500 hover:text-cyan-700 dark:border-white/10 dark:text-slate-200 dark:hover:text-cyan-300"
                    >
                      <Eye size={14} aria-hidden="true" />
                      Detalhes
                      <ChevronRight size={13} aria-hidden="true" />
                    </button>
                  </TableCell>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TableHeader({ children }: { children: React.ReactNode }) {
  return <th scope="col" className="whitespace-nowrap px-4 py-3 font-black">{children}</th>;
}

function TableCell({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <td className={`px-4 py-3 align-top ${className}`}>{children}</td>;
}

function StatusBadge({ status }: { status: PAVersion['status'] }) {
  const isVoid = status === 'void';
  return <span className={`inline-flex rounded-full border px-2 py-1 text-[10px] font-black ${isVoid ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/20 dark:text-rose-200' : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-200'}`}>{isVoid ? 'Anulado' : 'Ativo'}</span>;
}

export function formatPAValue(value: unknown): string {
  if (value === undefined) return 'Ausente';
  if (value === null) return 'null';
  if (typeof value === 'string') return value.length > 0 ? value : 'Ausente';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value) ?? 'Ausente';
  } catch {
    return 'Ausente';
  }
}

export function sanitizeCreatedByName(value: string, createdBy: string): string {
  const normalized = value.trim();
  if (!normalized || normalized === createdBy || normalized.includes('@')) return 'Gestor responsável';
  return normalized.replace(/[<>]/g, '').slice(0, 120) || 'Gestor responsável';
}

export function versionTypeLabel(value: PAVersion['versionType']): string {
  return value === 'initial' ? 'Inicial' : value === 'correction' ? 'Correção' : value === 'reopen' ? 'Reabertura' : 'Anulação';
}

export function formatMonth(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

export function formatDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
