'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import type { User } from '@/types';
import { ApiError } from '@/lib/api/client';
import { isSessionInvalidError, useUpdateUser } from '@/lib/hooks/useAdminWorkflows';
import { useAuth } from '@/lib/hooks/useAuth';

interface UserRoleEditorProps {
  user: Pick<User, 'id' | 'role'>;
  onUpdated?: (role: 'doctor' | 'manager') => void;
}

function roleLabel(role: 'doctor' | 'manager'): string {
  return role === 'manager' ? 'Gestor' : 'Médico';
}

function roleErrorMessage(error: unknown): string {
  if (error instanceof ApiError && [409, 500].includes(error.status)) {
    return 'Falha transacional. O papel anterior foi preservado.';
  }
  if (isSessionInvalidError(error)) return 'Sua sessão expirou. Atualize a página para entrar novamente.';
  return 'Não foi possível atualizar o papel. Tente novamente.';
}

export function UserRoleEditor({ user, onUpdated }: UserRoleEditorProps) {
  const { refresh } = useAuth();
  const [role, setRole] = useState<'doctor' | 'manager'>(user.role === 'manager' ? 'manager' : 'doctor');
  const [error, setError] = useState<string | null>(null);
  const { execute, isLoading } = useUpdateUser();
  const hasChanges = role !== user.role;

  useEffect(() => {
    setRole(user.role === 'manager' ? 'manager' : 'doctor');
    setError(null);
  }, [user.role]);

  const handleSave = async () => {
    if (!hasChanges || isLoading) return;
    const nextRole = role;
    setError(null);
    try {
      const response = await execute(user.id, { role: nextRole });
      if (response.status !== 'updated') {
        throw new Error('Unexpected role update response');
      }
      setRole(nextRole);
      onUpdated?.(nextRole);
    } catch (cause: unknown) {
      setRole(user.role === 'manager' ? 'manager' : 'doctor');
      setError(roleErrorMessage(cause));
      if (isSessionInvalidError(cause)) {
        void refresh().catch(() => undefined);
      }
    }
  };

  return (
    <div className="min-w-[138px]">
      <div className="flex items-center gap-1.5">
        <label className="sr-only" htmlFor={`role-${user.id}`}>Papel do usuário</label>
        <select
          id={`role-${user.id}`}
          value={role}
          onChange={(event) => setRole(event.target.value as 'doctor' | 'manager')}
          disabled={isLoading}
          className="min-h-9 flex-1 rounded-lg border border-gray-200 bg-white px-2 text-xs font-semibold text-[#041329] outline-none focus:border-[#00dce5] focus:ring-2 focus:ring-[#00dce5]/20 disabled:opacity-60 dark:border-[#1a3a4f] dark:bg-[#041329] dark:text-white"
        >
          <option value="doctor">{roleLabel('doctor')}</option>
          <option value="manager">{roleLabel('manager')}</option>
        </select>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={!hasChanges || isLoading}
          aria-label="Salvar papel"
          title="Salvar papel"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#00dce5] text-[#041329] transition hover:bg-[#00c4cc] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isLoading ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
        </button>
      </div>
      {error && <p role="alert" className="mt-1 max-w-[210px] text-[11px] font-semibold leading-4 text-red-600 dark:text-red-300">{error}</p>}
    </div>
  );
}
