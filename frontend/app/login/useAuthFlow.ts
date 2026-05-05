'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { useAuthContext } from '@/lib/contexts/AuthContext';

export const loginSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres'),
});

export const registerSchema = z
  .object({
    name: z.string().min(2, 'Nome deve ter no mínimo 2 caracteres'),
    email: z.string().email('Email inválido'),
    password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres'),
    confirmPassword: z.string(),
    acceptTerms: z.boolean().refine((val) => val === true, {
      message: 'Você deve aceitar os termos de uso',
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Senhas não coincidem',
    path: ['confirmPassword'],
  });

export function useAuthFlow() {
  const router = useRouter();
  const { refresh } = useAuthContext();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const loginSuccessRef = useRef(false);

  const login = async (data: z.infer<typeof loginSchema>) => {
    setError('');
    setLoading(true);
    try {
      const { API_URL } = await import('@/lib/config');
      const res = await fetch(`${API_URL}/api/auth/login/medico`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: data.email, password: data.password, accept_terms: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        const msg: string = json?.detail ?? 'Erro ao autenticar.';
        setError(
          msg.toLowerCase().includes('invalid') || msg.toLowerCase().includes('incorrect')
            ? 'Email ou senha incorretos'
            : msg
        );
        return;
      }
      const secure = window.location.protocol === 'https:' ? '; secure' : '';
      document.cookie = `sl_session_presence=1; path=/; max-age=14400; samesite=lax${secure}`;
      // Populate AuthContext user before navigating so ProtectedRoute doesn't
      // see the stale user=null state from the login page load.
      await refresh();
      loginSuccessRef.current = true;
      router.push(json.user?.role === 'manager' ? '/manager/dashboard' : '/dashboard');
    } catch {
      setError('Erro de conexão. Tente novamente.');
    } finally {
      if (!loginSuccessRef.current) setLoading(false);
    }
  };

  const register = async (data: z.infer<typeof registerSchema>) => {
    setError('');
    setSuccessMsg('');
    setLoading(true);
    try {
      const { supabase, isSupabaseConfigured } = await import('@/lib/supabase');
      if (!isSupabaseConfigured()) {
        setError('Supabase não configurado.');
        return;
      }
      const { error: sbError } = await supabase.auth.signUp({
        email: data.email,
        password: data.password,
        options: { data: { full_name: data.name, role: 'doctor' } },
      });
      if (sbError) {
        setError(sbError.message);
        return;
      }
      setSuccessMsg('Cadastro realizado! Verifique seu email para confirmar a conta.');
    } catch {
      setError('Erro ao cadastrar. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  return { login, register, loading, error, setError, successMsg, setSuccessMsg };
}
