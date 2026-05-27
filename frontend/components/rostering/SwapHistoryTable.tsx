'use client';
import { useEffect, useState } from 'react';
import { useRostering } from '@/hooks/useRostering';
import { ArrowLeftRight } from 'lucide-react';

interface SwapRequest { id: string; status: string; reason?: string; created_at: string; target_id: string; slot_id: string; }

const STATUS_LABELS: Record<string, { label: string; className: string }> = {
  pending: { label: 'Pendente', className: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400' },
  PENDING_MANAGER: { label: 'Pendente', className: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400' },
  PENDING_PEER: { label: 'Pendente', className: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400' },
  approved: { label: 'Aprovado', className: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' },
  APPROVED_MANUAL: { label: 'Aprovado', className: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' },
  APPROVED_AUTO: { label: 'Aprovado', className: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' },
  rejected: { label: 'Rejeitado', className: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' },
  REJECTED: { label: 'Rejeitado', className: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' },
  CANCELLED: { label: 'Cancelado', className: 'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300' },
};

const FILTERS = ['all', 'pending', 'approved', 'rejected'] as const;
type Filter = typeof FILTERS[number];

export function SwapHistoryTable() {
  const { getSwapRequests, loading, error } = useRostering();
  const [requests, setRequests] = useState<SwapRequest[]>([]);
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    getSwapRequests(filter === 'all' ? undefined : filter).then((data) => {
      if (data) setRequests(data);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  if (loading) return <div className="flex items-center justify-center py-12"><div className="w-6 h-6 border-2 border-[#E9C349] border-t-transparent rounded-full animate-spin" /></div>;
  if (error) return <div className="p-4 text-red-500 text-sm">Erro: {error}</div>;

  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${filter === f ? 'bg-[#E9C349] text-[#041329]' : 'bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/20'}`}
          >
            {f === 'all' ? 'Todos' : STATUS_LABELS[f]?.label ?? f}
          </button>
        ))}
      </div>

      {requests.length === 0 ? (
        <div className="text-center py-12 text-gray-500 dark:text-gray-400">
          <ArrowLeftRight className="mx-auto mb-2 opacity-40" size={32} />
          <p className="text-sm">Nenhuma solicitação encontrada.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-white/5">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-300">Data Solicitação</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-300">Status</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-300">Motivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-white/5">
              {requests.map((req) => {
                const s = STATUS_LABELS[req.status] ?? { label: req.status, className: 'bg-gray-100 text-gray-600' };
                return (
                  <tr key={req.id} className="hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                    <td className="px-4 py-3">{new Date(req.created_at).toLocaleDateString('pt-BR')}</td>
                    <td className="px-4 py-3"><span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${s.className}`}>{s.label}</span></td>
                    <td className="px-4 py-3 text-gray-500 dark:text-gray-400">{req.reason ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
