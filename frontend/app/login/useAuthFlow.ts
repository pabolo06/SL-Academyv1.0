'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import { z } from 'zod';
import { useEffect } from 'react';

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
  const { user, loading: authLoading } = useAuthContext();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [loginCompleted, setLoginCompleted] = useState(false);
  const loginSuccessRef = useRef(false);
  const authLoadingStartedRef = useRef(false);

  // Redirect once AuthContext has resolved the user after login.
  useEffect(() => {
    if (!loginCompleted) {
      authLoadingStartedRef.current = false;
      return;
    }
    if (authLoading) {
      authLoadingStartedRef.current = true;
      return;
    }
    if (user) {
      router.push(user.role === 'manager' ? '/manager/dashboard' : '/dashboard');
      return;
    }
    if (!authLoadingStartedRef.current) {
      return;
    }
    loginSuccessRef.current = false;
    authLoadingStartedRef.current = false;
    setLoginCompleted(false);
    setLoading(false);
    setError('Erro ao carregar perfil. Tente novamente.');
  }, [user, authLoading, loginCompleted, router]);

  // Safety net: unblock user after 8 s if nothing resolves.
  useEffect(() => {
    if (!loginCompleted) return;
    const timer = setTimeout(() => {
      loginSuccessRef.current = false;
      authLoadingStartedRef.current = false;
      setLoginCompleted(false);
      setLoading(false);
      setError('Tempo esgotado. Verifique sua conexão e tente novamente.');
    }, 8000);
    return () => clearTimeout(timer);
  }, [loginCompleted]);

  const login = async (data: z.infer<typeof loginSchema>) => {
    setError('');
    setLoading(true);
    try {
      const { supabase, isSupabaseConfigured } = await import('@/lib/supabase');
      if (isSupabaseConfigured()) {
        const { error: sbError } = await supabase.auth.signInWithPassword({
          email: data.email,
          password: data.password,
        });
        if (sbError) {
          setError(
            sbError.message === 'Invalid login credentials'
              ? 'Email ou senha incorretos'
              : sbError.message
          );
          return;
        }
        loginSuccessRef.current = true;
        setLoginCompleted(true);
        return;
      }
      setError('Supabase não configurado.');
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
