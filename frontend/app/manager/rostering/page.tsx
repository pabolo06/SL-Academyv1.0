'use client';

import { DashboardLayout } from '@/components/DashboardLayout';
import { MyScheduleTable } from '@/components/rostering/MyScheduleTable';
import { SwapRequestForm } from '@/components/rostering/SwapRequestForm';
import { SwapHistoryTable } from '@/components/rostering/SwapHistoryTable';
import { useState } from 'react';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import { Calendar, ArrowLeftRight, Clock } from 'lucide-react';

type Tab = 'schedule' | 'swap' | 'history';
interface Slot { slot_id: string; slot_date: string; shift: string; }

export default function RosteringPage() {
  const { user } = useAuthContext();
  const [activeTab, setActiveTab] = useState<Tab>('schedule');
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);

  if (!user) return null;

  const handleSwapClick = (slot: Slot) => {
    setSelectedSlot(slot);
    setActiveTab('swap');
  };

  const handleSwapSuccess = () => {
    setSelectedSlot(null);
    setActiveTab('history');
  };

  const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'schedule', label: 'Meus Plantões', icon: <Calendar size={16} /> },
    { id: 'swap', label: 'Solicitar Troca', icon: <ArrowLeftRight size={16} /> },
    { id: 'history', label: 'Histórico', icon: <Clock size={16} /> },
  ];

  return (
    <DashboardLayout requiredRole="manager">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-[#041329] dark:text-white">Gestão de Plantões</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Consulte seus plantões e solicite trocas</p>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-gray-200 dark:border-white/10">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-[#E9C349] text-[#041329] dark:text-white'
                  : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div>
          {activeTab === 'schedule' && (
            <MyScheduleTable doctorId={user.id} onSwapClick={handleSwapClick} />
          )}
          {activeTab === 'swap' && (
            selectedSlot ? (
              <SwapRequestForm
                slot={selectedSlot}
                onSuccess={handleSwapSuccess}
                onCancel={() => { setSelectedSlot(null); setActiveTab('schedule'); }}
              />
            ) : (
              <div className="text-center py-12 text-gray-500 dark:text-gray-400">
                <ArrowLeftRight className="mx-auto mb-2 opacity-40" size={32} />
                <p className="text-sm">Selecione um plantão na aba &quot;Meus Plantões&quot; para solicitar troca.</p>
              </div>
            )
          )}
          {activeTab === 'history' && (
            <SwapHistoryTable doctorId={user.id} />
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
