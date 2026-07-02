'use client';

import { DashboardLayout } from '@/components/DashboardLayout';
import { Wrench } from 'lucide-react';

export default function OccupationalPage() {
  return (
    <DashboardLayout requiredRole="manager">
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-6 text-center px-4">
        <div className="flex items-center justify-center w-20 h-20 rounded-full bg-amber-100 dark:bg-amber-900/30">
          <Wrench className="w-10 h-10 text-amber-500" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
            Manutenção técnica
          </h1>
          <p className="text-base text-amber-600 dark:text-amber-400 font-medium">
            Occupational legado restrito a gestores
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400 max-w-sm">
            Esta página permanece disponível apenas para manutenção operacional e não é promovida
            como fluxo ativo para médicos.
          </p>
        </div>
      </div>
    </DashboardLayout>
  );
}
