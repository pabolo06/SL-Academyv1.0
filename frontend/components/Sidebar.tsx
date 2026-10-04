'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, BookOpen, Calendar, HelpCircle,
  Settings, MessageSquare, ArrowLeftRight,
  Users, Stethoscope, Gauge, ClipboardList, UserRoundCheck, BarChart3, PhoneCall
} from 'lucide-react';
import { useAuth } from '@/lib/hooks/useAuth';

// Single source for both the desktop sidebar and the mobile drawer.
export const doctorNav = [
  { name: 'Dashboard operacional', href: '/dashboard', icon: LayoutDashboard },
  { name: 'Minha equipe', href: '/my-team', icon: UserRoundCheck },
  { name: 'Trilhas', href: '/tracks', icon: BookOpen },
  { name: 'Escala', href: '/shifts', icon: Calendar },
  { name: 'Sobreaviso', href: '/on-call', icon: PhoneCall },
  { name: 'Troca de Plantão', href: '/shifts/swap', icon: ArrowLeftRight },
  { name: 'Dúvidas', href: '/doubts', icon: HelpCircle },
];

export const managerNav = [
  { name: 'Cockpit Gerencial', href: '/manager/cockpit', icon: Gauge },
  { name: 'Intervenções Educacionais', href: '/manager/interventions', icon: ClipboardList },
  { name: 'Resultados do PA', href: '/manager/pa-results', icon: BarChart3 },
  { name: 'Painel de Escala IA', href: '/manager/rostering', icon: ArrowLeftRight },
  { name: 'Escala Operacional', href: '/manager/schedule', icon: Calendar },
  { name: 'Escala de Sobreaviso', href: '/manager/on-call', icon: PhoneCall },
  { name: 'Trocas de Plantão', href: '/manager/shift-swaps', icon: ArrowLeftRight },
  { name: 'Trilhas', href: '/manager/tracks', icon: Settings },
  { name: 'Equipe Hospitalar', href: '/manager/users', icon: Users },
  { name: 'Central de Dúvidas', href: '/manager/doubts', icon: MessageSquare },
];

export function Sidebar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const isManager = user?.role === 'manager';
  const homeHref = user ? (isManager ? '/manager/dashboard' : '/dashboard') : '/';

  const navItems = isManager ? managerNav : doctorNav;

  return (
    <aside className="w-80 bg-white dark:bg-[#0d1c32] h-screen border-r border-[#eceef0] dark:border-white/5 flex flex-col pt-8 pb-6 shadow-[0_20px_40px_-5px_rgba(4,19,41,0.02)] relative z-50 transition-colors duration-300">

      {/* Brand */}
      <div className="px-10 mb-8">
        <Link href={homeHref} className="flex items-center gap-3 group">
          <div className="w-12 h-12 bg-[#041329] dark:bg-white rounded-2xl flex items-center justify-center shadow-[0_10px_20px_-5px_rgba(4,19,41,0.2)] dark:shadow-[0_0_20px_rgba(255,255,255,0.1)] group-hover:scale-105 transition-transform">
            <Stethoscope className="text-[#00dce5] dark:text-[#041329]" size={24} />
          </div>
          <div className="flex flex-col">
            <span className="text-xl font-black text-[#041329] dark:text-white tracking-tighter">
              SL Academy
            </span>
            <span className="text-[10px] font-bold text-[#E9C349] uppercase tracking-widest leading-none">
              Educação Continuada
            </span>
          </div>
        </Link>
      </div>

      <div className="mt-8 mb-4 px-10">
        <h2 className="text-[11px] font-black text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-[0.2em]">Navegação</h2>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-6 space-y-1 overflow-y-auto custom-scrollbar">
        {navItems.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
          const Icon = item.icon;

          return (
            <Link
              key={item.name}
              href={item.href}
              className={`flex items-center gap-4 px-4 py-4 rounded-2xl font-bold transition-all duration-300 relative group
                ${isActive
                  ? 'bg-[#0d1c32] dark:bg-[#00dce5]/10 text-white dark:text-[#00dce5] shadow-[0_10px_20px_-5px_rgba(4,19,41,0.15)] dark:shadow-none'
                  : 'text-[#44474d] dark:text-[#b9c7e4] hover:bg-[#f7f9fb] dark:hover:bg-white/5 hover:text-[#041329] dark:hover:text-white'
                }
              `}
            >
              {isActive && (
                <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1.5 h-8 bg-[#00dce5] rounded-r-full shadow-[0_0_10px_rgba(0,220,229,0.5)]"></span>
              )}
              <Icon
                size={20}
                className={`transition-colors ${isActive ? 'text-[#00dce5]' : 'text-[#76849f] dark:text-[#b9c7e4] group-hover:text-[#041329] dark:group-hover:text-white'}`}
                strokeWidth={isActive ? 2.5 : 2}
              />
              <span className="text-[15px]">{item.name}</span>
            </Link>
          );
        })}
      </nav>

      {/* Footer / System Status */}
      <div className="px-10 pt-8 mt-auto border-t border-[#eceef0] dark:border-white/5">
        <div className="bg-[#f7f9fb] dark:bg-[#041329] p-5 rounded-2xl border border-white dark:border-white/5 flex flex-col gap-2 relative overflow-hidden group transition-colors">
          <div className="absolute top-0 right-0 w-24 h-24 bg-[#00dce5]/10 dark:bg-[#00dce5]/5 rounded-full blur-2xl group-hover:bg-[#00dce5]/20 transition-colors"></div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[#E9C349] shadow-[0_0_8px_rgba(233,195,73,0.6)]"></span>
            <span className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-wider">Status: Operacional</span>
          </div>
          <p className="text-[11px] font-semibold text-[#76849f] dark:text-slate-400 leading-relaxed">
            Latência de infraestrutura estável.
          </p>
        </div>
      </div>

    </aside>
  );
}
