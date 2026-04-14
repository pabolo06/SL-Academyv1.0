'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { DashboardLayout } from '@/components/DashboardLayout';
import { UserCard } from '@/components/Users/UserCard';
import { UsersTable } from '@/components/Users/UsersTable';

export default function UserManagementPage() {
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-7xl mx-auto space-y-6 pb-24">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="space-y-4"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
            <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest">
              Gestão de Recursos Humanos
            </span>
          </div>
          <h1 className="text-3xl md:text-5xl font-black text-[#041329] dark:text-white tracking-tighter">
            Gerenciar <span className="text-[#00dce5]">Utilizadores.</span>
          </h1>
          <p className="text-base font-semibold text-[#76849f] dark:text-[#b9c7e4] mt-2">
            Gerencie médicos e gestores do hospital de forma centralizada
          </p>
        </motion.div>

        {/* Stats */}
        <UserCard refreshKey={refreshKey} />

        {/* Table */}
        <UsersTable
          refreshKey={refreshKey}
          onRefresh={() => setRefreshKey(k => k + 1)}
        />
      </div>
    </DashboardLayout>
  );
}
