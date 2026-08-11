'use client';

/**
 * S5.4 — DossieCard
 * Shows doctor's performance rank (Bronze → Prata → Ouro → Platina) and
 * whether Elite auto-approval is active on the dashboard.
 */

import { useEffect, useState } from 'react';
import { Trophy, Zap, BookOpen, Star, Loader2 } from 'lucide-react';
import { fetchApi } from '@/lib/api/client';

interface EliteStatus {
  is_elite: boolean;
  rank: 'Bronze' | 'Prata' | 'Ouro' | 'Platina';
  avg_score: number;
  completion_pct: number;
  auto_approval_active: boolean;
}

// Literal class names required so Tailwind's purge/JIT includes them
const RANK_STYLES: Record<string, { bg: string; text: string; border: string; icon: string }> = {
  Bronze:  { bg: 'bg-amber-50 dark:bg-amber-950/20',   text: 'text-amber-700 dark:text-amber-400', border: 'border-amber-300 dark:border-amber-700', icon: '🥉' },
  Prata:   { bg: 'bg-gray-50 dark:bg-gray-800/40',     text: 'text-gray-600 dark:text-gray-300',   border: 'border-gray-300 dark:border-gray-600',   icon: '🥈' },
  Ouro:    { bg: 'bg-yellow-50 dark:bg-yellow-950/20', text: 'text-yellow-600 dark:text-yellow-400', border: 'border-yellow-400 dark:border-yellow-600', icon: '🥇' },
  Platina: { bg: 'bg-cyan-50 dark:bg-cyan-950/20',     text: 'text-cyan-600 dark:text-cyan-400',   border: 'border-cyan-400 dark:border-cyan-600',   icon: '💎' },
};

function ProgressBar({ value, max = 100, color }: { value: number; max?: number; color: string }) {
  const pct = Math.min(100, (value / max) * 100);
  return (
    <div className="w-full h-2 bg-gray-200 dark:bg-white/10 rounded-full overflow-hidden">
      <div
        className={`h-full rounded-full transition-all duration-500 ${color}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function DossieCard() {
  const [status, setStatus] = useState<EliteStatus | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchApi<EliteStatus>('/api/shift-swap/my-elite-status')
      .then(setStatus)
      .catch(() => setStatus(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="rounded-2xl border border-gray-200 dark:border-white/10 p-5 flex items-center justify-center h-40">
        <Loader2 size={20} className="animate-spin text-gray-400" />
      </div>
    );
  }

  if (!status) return null;

  const style = RANK_STYLES[status.rank] ?? RANK_STYLES.Bronze;

  return (
    <div className={`rounded-2xl border ${style.border} ${style.bg} p-5 space-y-4`}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy size={18} className={style.text} />
          <span className={`font-bold text-base ${style.text}`}>
            Dossiê de desempenho
          </span>
        </div>
        <span className="text-2xl" title={`Classificação ${status.rank}`}>
          {style.icon}
        </span>
      </div>

      {/* Rank badge */}
      <div className="flex items-center gap-2">
        <span className={`text-lg font-extrabold tracking-tight ${style.text}`}>
          {status.rank}
        </span>
        {status.auto_approval_active && (
          <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full bg-yellow-400 text-yellow-900">
            <Zap size={11} /> APROVAÇÃO AUTOMÁTICA ATIVADA
          </span>
        )}
      </div>

      {/* Metrics */}
      <div className="space-y-3">
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
            <span className="flex items-center gap-1">
              <Star size={11} /> Nota média (provas)
            </span>
            <span className="font-semibold text-gray-700 dark:text-gray-200">
              {status.avg_score.toFixed(1)}
              <span className="font-normal opacity-60"> / 100</span>
            </span>
          </div>
          <ProgressBar
            value={status.avg_score}
            color={status.avg_score >= 70 ? 'bg-green-500' : 'bg-yellow-400'}
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
            <span className="flex items-center gap-1">
              <BookOpen size={11} /> Conclusão de trilhas
            </span>
            <span className="font-semibold text-gray-700 dark:text-gray-200">
              {status.completion_pct.toFixed(1)}%
            </span>
          </div>
          <ProgressBar
            value={status.completion_pct}
            color={status.completion_pct >= 100 ? 'bg-green-500' : 'bg-yellow-400'}
          />
        </div>
      </div>

      {/* Elite hint */}
      {!status.auto_approval_active && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Complete <strong>100% dos treinamentos</strong> e alcance <strong>nota &gt;= 70</strong> para
          desbloquear autoaprovação de trocas.
        </p>
      )}
    </div>
  );
}
