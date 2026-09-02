'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { DashboardLayout } from '@/components/DashboardLayout';
import { TeamOrganizationPanel } from '@/components/Users/TeamOrganizationPanel';
import { UserCard } from '@/components/Users/UserCard';
import { TeamsPanel } from '@/components/Users/TeamsPanel';
import { UsersTable } from '@/components/Users/UsersTable';
import { useSectors, useTeams } from '@/lib/hooks/useManagerData';

export default function UserManagementPage() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedTeamId, setSelectedTeamId] = useState<string>('all');
  const { teams, isLoading, isError, refresh, createTeam, updateTeam, deleteTeam } = useTeams({
    includeInactive: true,
  });
  const { sectors } = useSectors();

  const handleTeamsChanged = () => {
    refresh();
    setRefreshKey(k => k + 1);
  };

  const handleTeamAssignmentChanged = () => {
    refresh();
  };

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-7xl mx-auto space-y-6 pb-24">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="rounded-[2rem] border border-transparent bg-white p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.06)] dark:border-white/5 dark:bg-[#0d1c32] dark:shadow-none"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
            <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest">
              Gestão da Equipe
            </span>
          </div>
          <h1 className="text-3xl md:text-5xl font-black text-[#041329] dark:text-white tracking-tighter">
            Equipe <span className="text-[#00dce5]">Hospitalar.</span>
          </h1>
          <p className="text-base font-semibold text-[#76849f] dark:text-[#b9c7e4] mt-2">
            Gerencie médicos e gestores do hospital de forma centralizada
          </p>
        </motion.div>

        {/* Stats */}
        <UserCard refreshKey={refreshKey} />

        <TeamsPanel
          teams={teams ?? []}
          sectors={sectors}
          loading={isLoading}
          error={isError ? 'Não foi possível carregar as equipes.' : ''}
          onCreateTeam={createTeam}
          onUpdateTeam={updateTeam}
          onDeleteTeam={deleteTeam}
          onChanged={handleTeamsChanged}
        />

        <TeamOrganizationPanel />

        {/* Table */}
        <UsersTable
          refreshKey={refreshKey}
          onRefresh={() => setRefreshKey(k => k + 1)}
          teams={teams ?? []}
          teamsLoading={isLoading}
          selectedTeamId={selectedTeamId}
          onSelectedTeamIdChange={setSelectedTeamId}
          onTeamAssignmentChanged={handleTeamAssignmentChanged}
        />
      </div>
    </DashboardLayout>
  );
}
