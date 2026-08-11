import { DashboardLayout } from '@/components/DashboardLayout';
import { PurgeDeletedRecordsPanel } from '@/components/PurgeDeletedRecordsPanel';

export default function PurgePage() {
  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-4xl space-y-6 pb-24">
        <header className="border-b border-gray-200 pb-6 dark:border-white/10">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-red-600 dark:text-red-400">Administração restrita</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-[#041329] dark:text-white">Limpeza administrativa</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#76849f] dark:text-[#b9c7e4]">Consulte e execute a limpeza permanente de registros excluídos com confirmação explícita.</p>
        </header>
        <PurgeDeletedRecordsPanel />
      </div>
    </DashboardLayout>
  );
}
