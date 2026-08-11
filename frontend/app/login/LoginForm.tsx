'use client';

import { useState } from 'react';
import { Mail, Lock, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { loginSchema } from './useAuthFlow';
import { z } from 'zod';
import type { LoginStatus } from '@/lib/auth';

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <p className="mt-1.5 text-xs text-red-400 flex items-center gap-1">{msg}</p>;
}

interface Props {
  loading: boolean;
  onSubmit: (data: z.infer<typeof loginSchema>) => Promise<void>;
  status?: LoginStatus;
  error?: string;
}

export function LoginForm({ loading, onSubmit, status = loading ? 'submitting' : 'idle', error }: Props) {
  const [loginData, setLoginData] = useState({ email: '', password: '' });
  const [loginErrors, setLoginErrors] = useState<Record<string, string>>({});
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErrors({});
    const result = loginSchema.safeParse(loginData);
    if (!result.success) {
      const errs: Record<string, string> = {};
      result.error.errors.forEach((err) => {
        if (err.path[0]) errs[err.path[0] as string] = err.message;
      });
      setLoginErrors(errs);
      return;
    }
    await onSubmit(result.data);
  };

  return (
    <form className="space-y-8" onSubmit={handleSubmit} data-login-status={status}>
      {error && (
        <div role="alert" aria-live="polite" className="p-5 bg-[#C41E3A]/10 border-l-4 border-[#C41E3A]">
          <p className="text-xs font-bold text-[#D6E3FF]">{error}</p>
        </div>
      )}
      <div className="space-y-3">
        <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">
          Institucional Email
        </label>
        <div className="relative group">
          <Mail
            className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#E9C349] transition-colors"
            size={18}
          />
          <input
            type="email"
            required
            value={loginData.email}
            onChange={(e) => setLoginData({ ...loginData, email: e.target.value })}
            className="w-full bg-[#0D1C32] border-none py-5 pl-14 pr-6 text-white font-medium focus:ring-1 focus:ring-[#E9C349]/30 transition-all placeholder:text-[#D6E3FF]/10 text-sm"
            placeholder="john.doe@hospital.com"
          />
        </div>
        <FieldError msg={loginErrors.email} />
      </div>

      <div className="space-y-3">
        <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">
          Clave de Seguridad
        </label>
        <div className="relative group">
          <Lock
            className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#E9C349] transition-colors"
            size={18}
          />
          <input
            type={showPassword ? 'text' : 'password'}
            required
            value={loginData.password}
            onChange={(e) => setLoginData({ ...loginData, password: e.target.value })}
            className="w-full bg-[#0D1C32] border-none py-5 pl-14 pr-14 text-white font-medium focus:ring-1 focus:ring-[#E9C349]/30 transition-all placeholder:text-[#D6E3FF]/10 text-sm"
            placeholder="••••••••"
          />
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
            className="absolute right-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 hover:text-[#E9C349]"
          >
            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        <FieldError msg={loginErrors.password} />
      </div>

      <button
        type="submit"
        disabled={loading}
        aria-busy={loading}
        className="w-full py-6 bg-[#E9C349] text-[#041329] font-black uppercase tracking-[0.3em] text-xs shadow-2xl hover:brightness-110 active:scale-[0.98] transition-all disabled:opacity-50 flex items-center justify-center gap-3"
      >
        {loading ? 'Verifying...' : 'Authenticate'}
        {!loading && <ArrowRight size={16} />}
      </button>
    </form>
  );
}
