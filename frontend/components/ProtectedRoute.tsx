'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/hooks/useAuth';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredRole?: 'manager' | 'doctor';
}

export function ProtectedRoute({ children, requiredRole }: ProtectedRouteProps) {
  const router = useRouter();
  const { user, initializing } = useAuth();

  useEffect(() => {
    // Never redirect while the initial session check is still in progress.
    // This is the root cause of the spurious logouts on navigation:
    // the component was redirecting during the async profile fetch window.
    if (initializing) return;

    if (!user) {
      const isManagerPath = window.location.pathname.startsWith('/manager') || window.location.pathname.startsWith('/admin');
      router.push(isManagerPath ? '/login-gestor' : '/login');
      return;
    }

    if (requiredRole && user.role !== requiredRole) {
      router.push(user.role === 'manager' ? '/manager/dashboard' : '/dashboard');
    }
  }, [user, initializing, requiredRole, router]);

  // Block render only during the very first session resolution.
  // After that, keep showing children even if a background re-fetch is running
  // so navigation between pages never unmounts the UI.
  if (initializing) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#041329]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-[#E9C349] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-bold text-[#D6E3FF]/40 uppercase tracking-widest">Verificando acesso...</p>
        </div>
      </div>
    );
  }

  if (!user || (requiredRole && user.role !== requiredRole)) {
    return null;
  }

  return <>{children}</>;
}
