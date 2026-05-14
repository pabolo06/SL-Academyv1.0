'use client';

/**
 * S5.3 — PendingSwapsTable
 * Displays pending swap requests for managers with deterministic Hard Rules badges.
 * M-06: Uses batch constraints endpoint to avoid N+1 API calls.
 */

import { useEffect, useState } from 'react';
import { CheckCircle, AlertTriangle, XCircle, Loader2, Clock, User, Calendar } from 'lucide-react';
import { ShiftSwapRequest, SwapConstraintWarning } from '@/types';
import { shiftSwapApi } from '@/lib/api';

interface ConstraintBadge {
  code: string;
  label: string;
  severity: 'ok' | 'warning' | 'error';
}

const CONSTRAINT_LABELS: Record<string, string> = {
  TARGET_CONFLICT: 'Conflito de Horário',
  REST_VIOLATION: 'Descanso < 11h',
  WORKLOAD_EXCEEDED: 'Carga Semanal Alta',
  ROLE_MISMATCH: 'Função Incompatível',
  SPECIALTY_MISMATCH: 'Especialidade Diferente',
  UNKNOWN_SHIFT: 'Turno Desconhecido',
};

function warningsToBadges(warnings: SwapConstraintWarning[]): ConstraintBadge[] {
  if (!warnings || warnings.length === 0) {
    return [{ code: 'OK', label: 'Sem Conflitos', severity: 'ok' }];
  }
  return warnings.map((w) => ({
    code: w.code,
    label: CONSTRAINT_LABELS[w.code] ?? w.code,
    severity: w.severity === 'error' ? 'error' : 'warning',
  }));
}

function ConstraintBadgeList({ badges }: { badges: ConstraintBadge[] }) {
  return (
    <div className="flex flex-wrap gap-1">
      {badges.map((b) => (
        <span
          key={b.code}
          className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium ${
            b.severity === 'ok'
              ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400'
              : b.severity === 'warning'
              ? 'bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400'
              : 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400'
          }`}
        >
          {b.severity === 'ok' ? (
            <CheckCircle size={10} />
          ) : b.severity === 'warning' ? (
            <AlertTriangle size={10} />
          ) : (
            <XCircle size={10} />
          )}
          {b.label}
        </span>
      ))}
    </div>
  );
}

interface PendingSwapsTableProps {
  requests: ShiftSwapRequest[];
  approvingId: string | null;
  rejectingId: string | null;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}

function shortId(id: string) {
  return `...${id.slice(-6)}`;
}

const STATUS_LABELS: Record<string, string> = {
  PENDING_MANAGER: 'Aguardando gestor',
  PENDING_PEER: 'Aguardando médico alvo',
  APPROVED_MANUAL: 'Aprovada',
  APPROVED_AUTO: 'Autoaprovada',
  REJECTED: 'Rejeitada',
  CANCELLED: 'Cancelada',
};

export function PendingSwapsTable({
  requests,
  approvingId,
  rejectingId,
  onApprove,
  onReject,
}: PendingSwapsTableProps) {
  const [constraintsMap, setConstraintsMap] = useState<Record<string, ConstraintBadge[]>>({});
  const [constraintsLoading, setConstraintsLoading] = useState(false);

  useEffect(() => {
    if (requests.length === 0) return;

    let cancelled = false;
    setConstraintsLoading(true);

    shiftSwapApi
      .batchConstraints(requests.map((r) => r.id))
      .then((results) => {
        if (cancelled) return;
        const map: Record<string, ConstraintBadge[]> = {};
        for (const [id, result] of Object.entries(results)) {
          map[id] = warningsToBadges((result as { warnings: SwapConstraintWarning[] }).warnings);
        }
        setConstraintsMap(map);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback: Record<string, ConstraintBadge[]> = {};
        for (const r of requests) {
          fallback[r.id] = [{ code: 'ERR', label: 'Erro ao validar', severity: 'warning' }];
        }
        setConstraintsMap(fallback);
      })
      .finally(() => {
        if (!cancelled) setConstraintsLoading(false);
      });

    return () => { cancelled = true; };
  }, [requests]);

  if (requests.length === 0) {
    return (
      <div className="text-center py-12 text-gray-500 dark:text-gray-400">
        <Clock size={32} className="mx-auto mb-3 opacity-40" />
        <p>Nenhuma solicitação pendente.</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-white/10">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-gray-50 dark:bg-white/5 text-left text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            <th className="px-4 py-3">Solicitante</th>
            <th className="px-4 py-3">Médico Alvo</th>
            <th className="px-4 py-3">Data</th>
            <th className="px-4 py-3">Motivo</th>
            <th className="px-4 py-3">Regras</th>
            <th className="px-4 py-3">Ações</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-white/5">
          {requests.map((req) => {
            const isActing = approvingId === req.id || rejectingId === req.id;
            const badges = constraintsMap[req.id];
            return (
              <tr
                key={req.id}
                className="hover:bg-gray-50 dark:hover:bg-white/5 transition-colors"
              >
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <User size={14} className="text-gray-400 shrink-0" />
                    <span className="text-gray-700 dark:text-gray-300">
                      {req.requester_name ?? shortId(req.requester_id)}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <User size={14} className="text-gray-400 shrink-0" />
                    <span className="text-gray-700 dark:text-gray-300">
                      {req.target_name ?? shortId(req.target_id)}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Calendar size={14} className="text-gray-400" />
                    <span className="text-gray-700 dark:text-gray-300">
                      {new Date(req.created_at).toLocaleDateString('pt-BR')}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3 max-w-[180px]">
                  <span className="text-gray-600 dark:text-gray-400 truncate block">
                    {req.reason || <em className="opacity-50">Sem motivo</em>}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {constraintsLoading && !badges ? (
                    <Loader2 size={12} className="animate-spin text-gray-400" />
                  ) : badges ? (
                    <ConstraintBadgeList badges={badges} />
                  ) : null}
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-2">
                    <button
                      onClick={() => onApprove(req.id)}
                      disabled={isActing}
                      className="px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
                    >
                      {approvingId === req.id ? (
                        <><Loader2 size={12} className="animate-spin" /> Aprovando...</>
                      ) : (
                        'Aprovar'
                      )}
                    </button>
                    <button
                      onClick={() => onReject(req.id)}
                      disabled={isActing}
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Rejeitar
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
