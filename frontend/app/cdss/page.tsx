'use client';

import Link from 'next/link';
import { ArrowLeft, Wrench } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';

export default function CdssPage() {
  return (
    <DashboardLayout requiredRole="manager">
      <div className="flex min-h-[60vh] items-center justify-center px-4">
        <section className="w-full max-w-lg text-center">
          <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-500/20 bg-amber-500/10">
            <Wrench className="h-8 w-8 text-amber-500" aria-hidden="true" />
          </div>

          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            Rota legada em manutenção
          </h1>

          <p className="mt-3 text-sm leading-6 text-gray-600 dark:text-gray-400">
            Esta tela permanece disponível apenas para compatibilidade técnica. O acesso ao
            dashboard continua sendo o caminho recomendado para as operações ativas.
          </p>

          <Link
            href="/manager/dashboard"
            className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-[#041329] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#0d1c32] dark:bg-white dark:text-[#041329] dark:hover:bg-[#D6E3FF]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Voltar ao dashboard
          </Link>
        </section>
      </div>
    </DashboardLayout>
  );
}
