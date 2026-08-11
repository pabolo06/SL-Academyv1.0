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
  const { user, initializing, sessionUnavailable, loading, refresh } = useAuth();

  useEffect(() => {
    // Never redirect while the initial session check is still in progress.
    // This is the root cause of the spurious logouts on navigation:
    // the component was redirecting during the async profile fetch window.
    if (initializing) return;

    if (!user && sessionUnavailable) return;

    if (!user) {
      const isManagerPath = window.location.pathname.startsWith('/manager') || window.location.pathname.startsWith('/admin');
      router.push(isManagerPath ? '/login-gestor' : '/login');
      return;
    }

    if (requiredRole && user.role !== requiredRole) {
      router.push(user.role === 'manager' ? '/manager/dashboard' : '/dashboard');
    }
  }, [user, initializing, requiredRole, router, sessionUnavailable]);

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

  if (sessionUnavailable && !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#041329] px-6">
        <div className="max-w-md text-center">
          <p role="alert" className="text-sm font-bold text-[#D6E3FF]">
            O serviço de autenticação está indisponível. Tente novamente.
          </p>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="mt-6 border border-[#E9C349]/40 px-5 py-3 text-xs font-black uppercase tracking-widest text-[#E9C349] transition hover:bg-[#E9C349]/10 disabled:opacity-50"
          >
            {loading ? 'Verificando...' : 'Tentar novamente'}
          </button>
        </div>
      </div>
    );
  }

  if (!user || (requiredRole && user.role !== requiredRole)) {
    return null;
  }

  return <>{children}</>;
}
