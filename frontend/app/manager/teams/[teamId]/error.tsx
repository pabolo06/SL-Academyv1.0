'use client';

import { AlertTriangle } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';

export default function TeamDossierError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  if (process.env.NODE_ENV !== 'production') {
    console.error('Team dossier render error:', error);
  }

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl pb-20">
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          <div className="flex items-start gap-3">
            <AlertTriangle size={18} />
            <div>
              <p className="font-black">Não foi possível abrir o dossiê da equipe.</p>
              <p className="mt-1 text-sm">Atualize a página ou tente novamente.</p>
              <button
                type="button"
                onClick={reset}
                className="mt-3 text-xs font-black uppercase tracking-widest underline"
              >
                Tentar novamente
              </button>
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
