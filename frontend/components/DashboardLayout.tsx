/**
 * SL Academy Platform - Dashboard Layout
 * Main layout with sidebar and header
 */

'use client';

import { useState } from 'react';
import { Sidebar, doctorNav, managerNav } from './Sidebar';
import { Header } from './Header';
import { ProtectedRoute } from './ProtectedRoute';
import AIAssistantButton from './AIAssistantButton';
import MobileDrawer from './MobileDrawer';
import { SystemHealthBanner } from './SystemHealthBanner';
import { useAuth } from '@/lib/hooks/useAuth';
import { LogOut } from 'lucide-react';

interface DashboardLayoutProps {
  children: React.ReactNode;
  requiredRole?: 'manager' | 'doctor';
}

export function DashboardLayout({ children, requiredRole }: DashboardLayoutProps) {
  const { user, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = user?.role === 'doctor' ? doctorNav : managerNav;
  const drawerItems = [
    ...navItems.map(({ name, href, icon: Icon }) => ({ icon: <Icon size={18} />, label: name, href })),
    { divider: true },
    { icon: <LogOut size={18} />, label: 'Sair', onClick: logout },
  ];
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
