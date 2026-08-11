/**
 * SL Academy Platform - Dashboard Layout
 * Main layout with sidebar and header
 */

'use client';

import { useState } from 'react';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { ProtectedRoute } from './ProtectedRoute';
import AIAssistantButton from './AIAssistantButton';
import MobileDrawer from './MobileDrawer';
import { SystemHealthBanner } from './SystemHealthBanner';
import { useAuth } from '@/lib/hooks/useAuth';
import {
  LayoutDashboard, BookOpen, Calendar, HelpCircle,
  Settings, MessageSquare, ArrowLeftRight,
  Users, LogOut, Gauge, ClipboardList, UserRoundCheck, BarChart3,
} from 'lucide-react';

interface DashboardLayoutProps {
  children: React.ReactNode;
  requiredRole?: 'manager' | 'doctor';
}

export function DashboardLayout({ children, requiredRole }: DashboardLayoutProps) {
  const { user, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const doctorItems = [
    { icon: <LayoutDashboard size={18} />, label: 'Dashboard operacional', href: '/dashboard' },
    { icon: <UserRoundCheck size={18} />, label: 'Minha equipe', href: '/my-team' },
    { icon: <BookOpen size={18} />, label: 'Trilhas', href: '/tracks' },
    { icon: <Calendar size={18} />, label: 'Escala', href: '/shifts' },
    { icon: <ArrowLeftRight size={18} />, label: 'Troca de Plantão', href: '/shifts/swap' },
    { icon: <HelpCircle size={18} />, label: 'Dúvidas', href: '/doubts' },
    { divider: true },
    { icon: <LogOut size={18} />, label: 'Sair', onClick: logout },
  ];

  const managerItems = [
    { icon: <Gauge size={18} />, label: 'Cockpit Gerencial', href: '/manager/cockpit' },
    { icon: <ClipboardList size={18} />, label: 'Intervenções Educacionais', href: '/manager/interventions' },
    { icon: <BarChart3 size={18} />, label: 'Resultados do PA', href: '/manager/pa-results' },
    { icon: <ArrowLeftRight size={18} />, label: 'Painel de Escala IA', href: '/manager/rostering' },
    { icon: <Calendar size={18} />, label: 'Escala Operacional', href: '/manager/schedule' },
    { icon: <ArrowLeftRight size={18} />, label: 'Trocas de Plantão', href: '/manager/shift-swaps' },
    { icon: <Settings size={18} />, label: 'Trilhas', href: '/manager/tracks' },
    { icon: <Users size={18} />, label: 'Equipe Hospitalar', href: '/manager/users' },
    { icon: <MessageSquare size={18} />, label: 'Central de Dúvidas', href: '/manager/doubts' },
    { divider: true },
    { icon: <LogOut size={18} />, label: 'Sair', onClick: logout },
  ];

  const drawerItems = user?.role === 'doctor' ? doctorItems : managerItems;
  const drawerTitle = user?.role === 'doctor' ? 'Área do Médico' : 'Painel Gerencial';

  return (
    <ProtectedRoute requiredRole={requiredRole}>
      <div className="flex min-h-screen bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white font-sans transition-colors duration-300">
        {/* Desktop Sidebar - hidden on mobile */}
        <div className="hidden md:flex md:flex-shrink-0">
          <Sidebar />
        </div>

        {/* Main content */}
        <div className="flex-1 flex flex-col min-w-0">
          <Header onMenuOpen={() => setMobileMenuOpen(true)} />
          {user?.role === 'manager' && <SystemHealthBanner />}
          <main className="flex-1 overflow-auto p-4 sm:p-6">
            {children}
          </main>
        </div>
      </div>

      {user?.role === 'manager' && <AIAssistantButton />}

      {/* Mobile Navigation Drawer */}
      <MobileDrawer
        items={drawerItems}
        title={drawerTitle}
        isOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
      />
    </ProtectedRoute>
  );
}
