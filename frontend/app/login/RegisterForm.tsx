'use client';

import { useState } from 'react';
import { Mail, User } from 'lucide-react';
import { registerSchema } from './useAuthFlow';
import { z } from 'zod';

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <p className="mt-1.5 text-xs text-red-400 flex items-center gap-1">{msg}</p>;
}

interface Props {
  loading: boolean;
  onSubmit: (data: z.infer<typeof registerSchema>) => Promise<void>;
}

export function RegisterForm({ loading, onSubmit }: Props) {
  const [regData, setRegData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
    acceptTerms: false,
  });
  const [regErrors, setRegErrors] = useState<Record<string, string>>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegErrors({});
    const result = registerSchema.safeParse(regData);
    if (!result.success) {
      const errs: Record<string, string> = {};
      result.error.errors.forEach((err) => {
        if (err.path[0]) errs[err.path[0] as string] = err.message;
      });
      setRegErrors(errs);
      return;
    }
    await onSubmit(result.data);
    if (!result.error) {
      setRegData({ name: '', email: '', password: '', confirmPassword: '', acceptTerms: false });
    }
  };

  return (
    <form className="space-y-6" onSubmit={handleSubmit}>
      <div className="space-y-2">
        <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">
          Full Name
        </label>
        <div className="relative group">
          <User
            className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#E9C349] transition-colors"
            size={18}
          />
          <input
            type="text"
            required
            value={regData.name}
            onChange={(e) => setRegData({ ...regData, name: e.target.value })}
            className="w-full bg-[#0D1C32] border-none py-4 pl-14 pr-6 text-white font-medium focus:ring-1 focus:ring-[#E9C349]/30 transition-all placeholder:text-[#D6E3FF]/10 text-sm"
            placeholder="Dr. João Silva"
          />
        </div>
        <FieldError msg={regErrors.name} />
      </div>

      <div className="space-y-2">
        <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">
          Email
        </label>
        <div className="relative group">
          <Mail
            className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#E9C349] transition-colors"
            size={18}
          />
          <input
            type="email"
            required
            value={regData.email}
            onChange={(e) => setRegData({ ...regData, email: e.target.value })}
            className="w-full bg-[#0D1C32] border-none py-4 pl-14 pr-6 text-white font-medium focus:ring-1 focus:ring-[#E9C349]/30 transition-all placeholder:text-[#D6E3FF]/10 text-sm"
            placeholder="email@institucional.com"
          />
        </div>
        <FieldError msg={regErrors.email} />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40">
            Password
          </label>
          <input
            type="password"
            required
            value={regData.password}
            onChange={(e) => setRegData({ ...regData, password: e.target.value })}
            className="w-full bg-[#0D1C32] border-none py-4 px-6 text-white font-medium focus:ring-1 focus:ring-[#E9C349]/30 transition-all text-sm"
          />
          <FieldError msg={regErrors.password} />
        </div>
        <div className="space-y-2">
          <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40">
            Confirm
          </label>
          <input
            type="password"
            required
            value={regData.confirmPassword}
            onChange={(e) => setRegData({ ...regData, confirmPassword: e.target.value })}
            className="w-full bg-[#0D1C32] border-none py-4 px-6 text-white font-medium focus:ring-1 focus:ring-[#E9C349]/30 transition-all text-sm"
          />
          <FieldError msg={regErrors.confirmPassword} />
        </div>
      </div>

      <div className="flex items-start gap-3 py-2">
        <input
          type="checkbox"
          checked={regData.acceptTerms}
          onChange={(e) => setRegData({ ...regData, acceptTerms: e.target.checked })}
          className="mt-1 h-4 w-4 bg-white/5 border-white/10 text-[#E9C349] focus:ring-0 focus:ring-offset-0 transition-all"
        />
        <label className="text-[10px] font-bold text-[#D6E3FF]/30 leading-normal uppercase tracking-tighter">
          Acuerdo de confidencialidad y términos de uso hospitalar.
        </label>
      </div>
      <FieldError msg={regErrors.acceptTerms} />

      <button
        type="submit"
        disabled={loading}
        className="w-full py-6 bg-[#E9C349] text-[#041329] font-black uppercase tracking-[0.3em] text-xs shadow-2xl hover:brightness-110 active:scale-[0.98] transition-all disabled:opacity-50"
      >
        {loading ? 'Registrando...' : 'Register Professional'}
      </button>
    </form>
  );
}
