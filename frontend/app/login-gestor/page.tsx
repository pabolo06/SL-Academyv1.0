'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import { z } from 'zod';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShieldCheck,
  ArrowRight,
  Lock,
  Mail,
  Eye,
  EyeOff,
  Activity,
  CheckCircle2,
  Building2,
} from 'lucide-react';

const loginSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres'),
});

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <p className="mt-1.5 text-xs text-red-400 flex items-center gap-1">{msg}</p>;
}

function GestorLoginContent() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuthContext();
  const [isLoading, setIsLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginCompleted, setLoginCompleted] = useState(false);
  const loginSuccessRef = useRef(false);
  const authLoadingStartedRef = useRef(false);

  const [loginData, setLoginData] = useState({ email: '', password: '' });
  const [loginErrors, setLoginErrors] = useState<Record<string, string>>({});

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
      if (user.role !== 'manager') {
        loginSuccessRef.current = false;
        authLoadingStartedRef.current = false;
        setLoginCompleted(false);
        setIsLoading(false);
        setApiError('Acesso negado. Este portal é exclusivo para gestores.');
        // Sign out the non-manager user
        import('@/lib/supabase').then(({ supabase }) => supabase.auth.signOut());
        return;
      }
      router.push('/manager/dashboard');
      return;
    }
    if (!authLoadingStartedRef.current) return;
    loginSuccessRef.current = false;
    authLoadingStartedRef.current = false;
    setLoginCompleted(false);
    setIsLoading(false);
    setApiError('Erro ao carregar perfil. Tente novamente.');
  }, [user, authLoading, loginCompleted, router]);

  useEffect(() => {
    if (!loginCompleted) return;
    const timer = setTimeout(() => {
      loginSuccessRef.current = false;
      authLoadingStartedRef.current = false;
      setLoginCompleted(false);
      setIsLoading(false);
      setApiError('Tempo esgotado. Verifique sua conexão e tente novamente.');
    }, 8000);
    return () => clearTimeout(timer);
  }, [loginCompleted]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError('');
    setLoginErrors({});

    const result = loginSchema.safeParse(loginData);
    if (!result.success) {
      const errs: Record<string, string> = {};
      result.error.errors.forEach((err) => { if (err.path[0]) errs[err.path[0] as string] = err.message; });
      setLoginErrors(errs);
      return;
    }

    setIsLoading(true);
    try {
      const { supabase, isSupabaseConfigured } = await import('@/lib/supabase');
      if (isSupabaseConfigured()) {
        const { error } = await supabase.auth.signInWithPassword({
          email: loginData.email,
          password: loginData.password,
        });
        if (error) {
          setApiError(error.message === 'Invalid login credentials' ? 'Email ou senha incorretos' : error.message);
          return;
        }
        loginSuccessRef.current = true;
        setLoginCompleted(true);
        return;
      }
      setApiError('Supabase não configurado.');
    } catch {
      setApiError('Erro de conexão. Tente novamente.');
    } finally {
      if (!loginSuccessRef.current) setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex bg-[#041329] selection:bg-[#00dce5]/20">
      {/* ── Left Panel ────────────────────────────────────────────── */}
      <div className="hidden lg:flex lg:w-[45%] flex-col justify-between p-20 bg-[#050f1c] relative overflow-hidden border-r border-white/5">
        <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-[#00dce5]/5 rounded-full blur-[140px] -z-0" />
        <div className="absolute -bottom-40 -left-40 w-80 h-80 bg-[#00dce5]/3 rounded-full blur-[100px] -z-0" />

        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-24">
            <div className="w-12 h-12 bg-[#041329] flex items-center justify-center border border-white/10">
              <Building2 className="text-[#00dce5]" size={26} />
            </div>
            <span className="text-3xl font-black text-white tracking-widest">OSLO</span>
          </div>

          <h2 className="text-5xl font-black text-white leading-[1.1] tracking-tighter mb-8">
            Portal de <br /> Gestão <br /> <span className="text-[#00dce5]">Institucional.</span>
          </h2>
          <p className="text-xl text-[#D6E3FF]/40 font-semibold max-w-sm leading-relaxed mb-20">
            Acesso exclusivo para gestores hospitalares. Controle completo sobre equipes, trilhas e indicadores.
          </p>

          <div className="space-y-8">
            {[
              { icon: ShieldCheck, title: "Acesso Administrativo", color: "text-[#00dce5]" },
              { icon: Activity, title: "Painel de Controle", color: "text-[#E9C349]" },
              { icon: CheckCircle2, title: "Compliance Total", color: "text-white" }
            ].map((item, idx) => (
              <div key={idx} className="flex items-center gap-4 group">
                <div className={`w-10 h-10 flex items-center justify-center bg-white/5 ${item.color}`}>
                  <item.icon size={20} strokeWidth={1.5} />
                </div>
                <span className="text-[11px] font-black uppercase tracking-[0.2em] text-[#D6E3FF]/60 group-hover:text-white transition-colors">{item.title}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="relative z-10 pt-20 border-t border-white/5">
          <p className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-[0.5em]">Global Hospital Infrastructure © 2026</p>
        </div>
      </div>

      {/* ── Right Panel: Form ───────────────────────────────────── */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 lg:px-20 relative p-12 bg-[#041329]">
        <div className="w-full max-w-md">
          {/* Mobile Logo Only */}
          <div className="flex justify-center mb-16 lg:hidden">
            <Building2 className="text-[#00dce5]" size={40} />
          </div>

          <div className="mb-12">
            <h1 className="text-3xl font-black text-white tracking-tighter uppercase mb-3">
              Acesso Gestor
            </h1>
            <div className="h-1 w-12 bg-[#00dce5] mb-6" />
            <p className="text-[#D6E3FF]/40 font-bold uppercase tracking-widest text-[10px]">
              Insira suas credenciais de gestor
            </p>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key="gestor-login"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
            >
              {apiError && (
                <div className="mb-8 p-5 bg-[#C41E3A]/10 border-l-4 border-[#C41E3A] flex gap-4 items-center">
                  <Lock className="text-[#C41E3A]" size={16} />
                  <p className="text-xs font-bold text-[#D6E3FF]">{apiError}</p>
                </div>
              )}

              <form className="space-y-8" onSubmit={handleLogin}>
                <div className="space-y-3">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">Email Institucional</label>
                  <div className="relative group">
                    <Mail className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#00dce5] transition-colors" size={18} />
                    <input
                      type="email"
                      required
                      value={loginData.email}
                      onChange={(e) => setLoginData({ ...loginData, email: e.target.value })}
                      className="w-full bg-[#0D1C32] border-none py-5 pl-14 pr-6 text-white font-medium focus:ring-1 focus:ring-[#00dce5]/30 transition-all placeholder:text-[#D6E3FF]/10 text-sm"
                      placeholder="gestor@hospital.com"
                    />
                  </div>
                  <FieldError msg={loginErrors.email} />
                </div>

                <div className="space-y-3">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">Senha de Acesso</label>
                  <div className="relative group">
                    <Lock className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#00dce5] transition-colors" size={18} />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={loginData.password}
                      onChange={(e) => setLoginData({ ...loginData, password: e.target.value })}
                      className="w-full bg-[#0D1C32] border-none py-5 pl-14 pr-14 text-white font-medium focus:ring-1 focus:ring-[#00dce5]/30 transition-all placeholder:text-[#D6E3FF]/10 text-sm"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 hover:text-[#00dce5]"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  <FieldError msg={loginErrors.password} />
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-6 bg-[#00dce5] text-[#041329] font-black uppercase tracking-[0.3em] text-xs shadow-2xl hover:brightness-110 active:scale-[0.98] transition-all disabled:opacity-50 flex items-center justify-center gap-3"
                >
                  {isLoading ? 'Verificando...' : 'Autenticar'}
                  {!isLoading && <ArrowRight size={16} />}
                </button>
              </form>
            </motion.div>
          </AnimatePresence>

          <div className="mt-16 pt-12 border-t border-white/5 flex flex-col gap-6">
            <Link href="/login" className="text-[11px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.4em] hover:text-[#E9C349] transition-all flex items-center gap-4 group">
              <div className="w-1 h-1 bg-[#E9C349] group-hover:w-4 transition-all" />
              Acesso Médico
            </Link>

            <Link href="/" className="text-[10px] font-black text-[#D6E3FF]/10 hover:text-white transition-all">
              ← Back to Operational Center
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function GestorLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#041329]">
          <div className="w-8 h-8 border-2 border-[#00dce5] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <GestorLoginContent />
    </Suspense>
  );
}
