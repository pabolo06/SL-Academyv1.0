'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import {
  loginUser,
  markSessionAuthenticated,
  type LoginMode,
  type LoginStatus,
} from '@/lib/auth';
import { ApiError } from '@/lib/api/client';

export const loginSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres'),
});

function messageForLoginError(error: unknown): { status: LoginStatus; message: string } {
  if (error instanceof ApiError) {
    if (error.status === 401) return { status: 'invalid_credentials', message: 'Email ou senha incorretos.' };
    if (error.status === 429) return { status: 'rate_limited', message: 'Limite de tentativas excedido. Aguarde e tente novamente.' };
    if (error.status === 503) return { status: 'service_unavailable', message: 'O serviço de autenticação está indisponível. Tente novamente.' };
    if (error.status === 403) return { status: 'access_denied', message: 'Acesso negado para este portal.' };
  }
  return { status: 'service_unavailable', message: 'Não foi possível conectar ao serviço. Tente novamente.' };
}

export function useAuthFlow(mode: LoginMode = 'doctor', redirectPath?: string) {
  const router = useRouter();
  const { refresh } = useAuthContext();
  const [status, setStatus] = useState<LoginStatus>('idle');
  const [error, setError] = useState('');
  const loginSuccessRef = useRef(false);

  const login = async (data: z.infer<typeof loginSchema>) => {
    setError('');
    setStatus('submitting');
    loginSuccessRef.current = false;
    try {
      await loginUser(mode, data);
      const profile = await refresh();
      if (!profile) throw new ApiError(503, 'Session could not be hydrated');
      markSessionAuthenticated();
      loginSuccessRef.current = true;
      setStatus('idle');
      router.push(redirectPath ?? (mode === 'manager' ? '/manager/dashboard' : '/dashboard'));
    } catch (err: unknown) {
      const failure = messageForLoginError(err);
      setStatus(failure.status);
      setError(failure.message);
    } finally {
      if (loginSuccessRef.current) setStatus('idle');
    }
  };

  return { login, loading: status === 'submitting', error, status };
}
