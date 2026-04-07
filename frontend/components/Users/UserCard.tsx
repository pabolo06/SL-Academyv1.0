'use client';

import { useEffect, useState } from 'react';
import { Users, Stethoscope, ShieldCheck, Star } from 'lucide-react';
import { motion } from 'framer-motion';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { useAuth } from '@/lib/hooks/useAuth';

interface Stats {
  total: number;
  doctors: number;
  managers: number;
  focalPoints: number;
}

interface UserCardProps {
  refreshKey?: number;
}

export function UserCard({ refreshKey = 0 }: UserCardProps) {
  const { user } = useAuth();
  const [stats, setStats] = useState<Stats>({ total: 0, doctors: 0, managers: 0, focalPoints: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user?.hospital_id || !isSupabaseConfigured()) return;

    Promise.resolve(
      supabase
        .from('profiles')
        .select('role, is_focal_point')
        .eq('hospital_id', user.hospital_id)
        .is('deleted_at', null)
    ).then(({ data }) => {
      const rows = data || [];
      setStats({
        total: rows.length,
        doctors: rows.filter(r => r.role === 'doctor').length,
        managers: rows.filter(r => r.role === 'manager').length,
        focalPoints: rows.filter(r => r.is_focal_point).length,
      });
    }).catch(() => {}).finally(() => setLoading(false));
  }, [user?.hospital_id, refreshKey]);

  const cards = [
    { label: 'Total de Utilizadores', value: stats.total, icon: Users, color: 'text-[#00dce5]', bg: 'bg-[#00dce5]/10' },
    { label: 'Médicos', value: stats.doctors, icon: Stethoscope, color: 'text-blue-400', bg: 'bg-blue-400/10' },
    { label: 'Gestores', value: stats.managers, icon: ShieldCheck, color: 'text-violet-400', bg: 'bg-violet-400/10' },
    { label: 'Pontos Focais', value: stats.focalPoints, icon: Star, color: 'text-amber-400', bg: 'bg-amber-400/10' },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="grid grid-cols-2 lg:grid-cols-4 gap-4"
    >
      {cards.map((card, i) => {
        const Icon = card.icon;
        return (
          <motion.div
            key={card.label}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.07 }}
            className="bg-white dark:bg-[#0d1c32] rounded-2xl p-5 border border-transparent dark:border-[#00dce5]/10 hover:border-[#00dce5]/30 transition-all"
          >
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${card.bg} mb-3`}>
              <Icon size={20} className={card.color} />
            </div>
            <div className="text-2xl font-black text-[#041329] dark:text-white">
              {loading ? <span className="inline-block w-8 h-7 bg-gray-200 dark:bg-[#1a3a4f] rounded animate-pulse" /> : card.value}
            </div>
            <div className="text-xs font-semibold text-[#76849f] dark:text-[#b9c7e4] mt-0.5">{card.label}</div>
          </motion.div>
        );
      })}
    </motion.div>
  );
}
