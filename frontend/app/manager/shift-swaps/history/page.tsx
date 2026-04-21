'use client';

import { Clock } from 'lucide-react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';

export default function ShiftSwapsHistoryPage() {
  return (
    <DashboardLayout requiredRole="manager">
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-6 text-center px-4">
        <div className="flex items-center justify-center w-20 h-20 rounded-full bg-blue-100 dark:bg-blue-900/30">
          <Clock className="w-10 h-10 text-blue-500" />
        </div>
        <div className="space-y-2 max-w-sm">
          <h1 className="text-3xl font-black text-[#041329] dark:text-white tracking-tighter">
            Histórico de Trocas
          </h1>
          <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
            Em desenvolvimento
          </p>
          <p className="text-sm font-semibold text-[#44474d] dark:text-slate-300 leading-relaxed mt-3">
            O histórico completo de trocas aprovadas e rejeitadas estará disponível em breve.
          </p>
        </div>
        <Link
          href="/manager/shift-swaps"
          className="mt-2 px-6 py-3 bg-[#041329] dark:bg-[#E9C349] text-white dark:text-[#041329] rounded-2xl text-xs font-black uppercase tracking-widest hover:opacity-90 transition-all shadow-[0_10px_30px_-10px_rgba(4,19,41,0.2)]"
        >
          Ver solicitações pendentes
        </Link>
      </div>
    </DashboardLayout>
  );
}
