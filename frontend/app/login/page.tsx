'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import { z } from 'zod';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Stethoscope,
  ShieldCheck,
  ArrowRight,
  Lock,
  Mail,
  User,
  Eye,
  EyeOff,
  ChevronRight,
  Activity,
  CheckCircle2
} from 'lucide-react';

const loginSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres'),
});

const registerSchema = z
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

function EyeIcon({ open }: { open: boolean }) {
  return open ? (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  ) : (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
    </svg>
  );
}

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <p className="mt-1.5 text-xs text-red-400 flex items-center gap-1">{msg}</p>;
}

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading } = useAuthContext();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [isLoading, setIsLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  // Tracks successful login so the effect re-runs even if user/authLoading
  // are already in their final state (e.g. cached session or fast profile fetch)
  const [loginCompleted, setLoginCompleted] = useState(false);
  const loginSuccessRef = useRef(false); // ref for finally block (avoids stale closure)
  // Tracks whether authLoading went true AFTER loginCompleted was set.
  // Without this, the effect can fire during the race window (authLoading=false,
  // user=null) before onAuthStateChange has had a chance to run, producing a
  // false "profile load failed" error that masks the real login success.
  const authLoadingStartedRef = useRef(false);

  const [loginData, setLoginData] = useState({ email: '', password: '' });
  const [loginErrors, setLoginErrors] = useState<Record<string, string>>({});

  const [regData, setRegData] = useState({ name: '', email: '', password: '', confirmPassword: '', acceptTerms: false });
  const [regErrors, setRegErrors] = useState<Record<string, string>>({});

  const role = searchParams.get('role') || 'doctor';
  const isManager = role === 'manager';

  // Redirect once AuthContext has resolved the user after login.
  // Uses loginCompleted (state) instead of a ref so the effect always
  // re-runs when login succeeds, even if user/authLoading didn't change.
  useEffect(() => {
    if (!loginCompleted) {
      authLoadingStartedRef.current = false; // reset on each new login attempt
      return;
    }
    if (authLoading) {
      authLoadingStartedRef.current = true; // onAuthStateChange has started its cycle
      return;
    }
    if (user) {
      router.push(user.role === 'manager' ? '/manager/dashboard' : '/dashboard');
      return;
    }
    // user=null, authLoading=false, loginCompleted=true
    if (!authLoadingStartedRef.current) {
      // Race window: onAuthStateChange hasn't fired yet — wait for it.
      return;
    }
    // Auth completed its loading cycle but user is still null → real failure.
    loginSuccessRef.current = false;
    authLoadingStartedRef.current = false;
    setLoginCompleted(false);
    setIsLoading(false);
    setApiError('Erro ao carregar perfil. Tente novamente.');
  }, [user, authLoading, loginCompleted, router]);

  // Safety net: if nothing resolves within 8 s (e.g. profile fetch hangs),
  // unblock the user so they can retry.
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
        // Signal the useEffect to redirect once AuthContext populates user.
        // Setting state (not just ref) ensures the effect re-runs even if
        // user/authLoading are already in their final state.
        loginSuccessRef.current = true;
        setLoginCompleted(true);
        // isLoading stays true while AuthContext resolves (shows "Verifying...")
        return;
      }
      setApiError('Supabase não configurado.');
    } catch {
      setApiError('Erro de conexão. Tente novamente.');
    } finally {
      // Only clear loading on error paths; success keeps it true until redirect
      if (!loginSuccessRef.current) setIsLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError('');
    setSuccessMsg('');
    setRegErrors({});

    const result = registerSchema.safeParse(regData);
    if (!result.success) {
      const errs: Record<string, string> = {};
      result.error.errors.forEach((err) => { if (err.path[0]) errs[err.path[0] as string] = err.message; });
      setRegErrors(errs);
      return;
    }

    setIsLoading(true);
    try {
      const { supabase, isSupabaseConfigured } = await import('@/lib/supabase');
      if (!isSupabaseConfigured()) { setApiError('Supabase não configurado.'); return; }

      const { error } = await supabase.auth.signUp({
        email: regData.email,
        password: regData.password,
        options: { data: { full_name: regData.name, role } },
      });

      if (error) { setApiError(error.message); return; }
      setSuccessMsg('Cadastro realizado! Verifique seu email para confirmar a conta.');
      setRegData({ name: '', email: '', password: '', confirmPassword: '', acceptTerms: false });
    } catch {
      setApiError('Erro ao cadastrar. Tente novamente.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex bg-[#041329] selection:bg-[#E9C349]/30">
      {/* ── Left Panel: Clinical Brand Presence ────────────────────── */}
      <div className="hidden lg:flex lg:w-[45%] flex-col justify-between p-20 bg-[#0A192F] relative overflow-hidden border-r border-white/5">
        {/* Background Depth */}
        <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-[#E9C349]/5 rounded-full blur-[140px] -z-0" />
        <div className="absolute -bottom-40 -left-40 w-80 h-80 bg-[#C41E3A]/5 rounded-full blur-[100px] -z-0" />

        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-24">
            <div className="w-12 h-12 bg-[#041329] flex items-center justify-center border border-white/10">
              <Stethoscope className="text-[#E9C349]" size={26} />
            </div>
            <span className="text-3xl font-black text-white tracking-widest">OSLO</span>
          </div>

          <h2 className="text-5xl font-black text-white leading-[1.1] tracking-tighter mb-8">
            Autoridade <br /> em Educação <br /> <span className="text-[#E9C349]">Standalone.</span>
          </h2>
          <p className="text-xl text-[#D6E3FF]/40 font-semibold max-w-sm leading-relaxed mb-20">
            A plataforma definitiva para instituições que exigem precisão absoluta e resiliência clínica.
          </p>

          <div className="space-y-8">
            {[
              { icon: ShieldCheck, title: "Compliance SHA-512", color: "text-[#C41E3A]" },
              { icon: Activity, title: "Biometria Cognitiva", color: "text-[#E9C349]" },
              { icon: CheckCircle2, title: "SLA Tier 4", color: "text-white" }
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

      {/* ── Right Panel: The Surgical Form ─────────────────────────── */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 lg:px-20 relative p-12 bg-[#041329]">
        <div className="w-full max-w-md">
          {/* Mobile Logo Only */}
          <div className="flex justify-center mb-16 lg:hidden">
            <Stethoscope className="text-[#E9C349]" size={40} />
          </div>

          <div className="mb-12">
            <h1 className="text-3xl font-black text-white tracking-tighter uppercase mb-3">
              {isManager ? 'Acesso Administrativo' : 'Portal do Médico'}
            </h1>
            <div className="h-1 w-12 bg-[#E9C349] mb-6" />
            <p className="text-[#D6E3FF]/40 font-bold uppercase tracking-widest text-[10px]">
              {tab === 'login' ? 'Insira suas credenciais de acesso' : 'Inicie seu registro institucional'}
            </p>
          </div>

          {/* Form Tabs: Clean & Minimal */}
          <div className="flex gap-10 mb-12 border-b border-white/5">
            <button
              onClick={() => { setTab('login'); setApiError(''); setSuccessMsg(''); }}
              className={`pb-4 text-[11px] font-black uppercase tracking-[0.2em] transition-all border-b-2 ${tab === 'login' ? 'border-[#E9C349] text-white' : 'border-transparent text-[#D6E3FF]/20 hover:text-[#D6E3FF]/50'
                }`}
            >
              Sign In
            </button>
            <button
              onClick={() => { setTab('register'); setApiError(''); setSuccessMsg(''); }}
              className={`pb-4 text-[11px] font-black uppercase tracking-[0.2em] transition-all border-b-2 ${tab === 'register' ? 'border-[#E9C349] text-white' : 'border-transparent text-[#D6E3FF]/20 hover:text-[#D6E3FF]/50'
                }`}
            >
              Create Identity
            </button>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
            >
              {/* Alerts */}
              {apiError && (
                <div className="mb-8 p-5 bg-[#C41E3A]/10 border-l-4 border-[#C41E3A] flex gap-4 items-center">
                  <Lock className="text-[#C41E3A]" size={16} />
                  <p className="text-xs font-bold text-[#D6E3FF]">{apiError}</p>
                </div>
              )}
              {successMsg && (
                <div className="mb-8 p-5 bg-[#E9C349]/10 border-l-4 border-[#E9C349] flex gap-4 items-center">
                  <CheckCircle2 className="text-[#E9C349]" size={16} />
                  <p className="text-xs font-bold text-[#D6E3FF]">{successMsg}</p>
                </div>
              )}

              {tab === 'login' ? (
                <form className="space-y-8" onSubmit={handleLogin}>
                  <div className="space-y-3">
                    <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">Institucional Email</label>
                    <div className="relative group">
                      <Mail className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#E9C349] transition-colors" size={18} />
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
                    <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">Clave de Seguridad</label>
                    <div className="relative group">
                      <Lock className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#E9C349] transition-colors" size={18} />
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
                        className="absolute right-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 hover:text-[#E9C349]"
                      >
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                    <FieldError msg={loginErrors.password} />
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-6 bg-[#E9C349] text-[#041329] font-black uppercase tracking-[0.3em] text-xs shadow-2xl hover:brightness-110 active:scale-[0.98] transition-all disabled:opacity-50 flex items-center justify-center gap-3"
                  >
                    {isLoading ? 'Verifying...' : 'Authenticate'}
                    {!isLoading && <ArrowRight size={16} />}
                  </button>
                </form>
              ) : (
                <form className="space-y-6" onSubmit={handleRegister}>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">Full Name</label>
                    <div className="relative group">
                      <User className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#E9C349] transition-colors" size={18} />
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
                    <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40 ml-1">Email</label>
                    <div className="relative group">
                      <Mail className="absolute left-5 top-1/2 -translate-y-1/2 text-[#D6E3FF]/20 group-focus-within:text-[#E9C349] transition-colors" size={18} />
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
                      <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40">Password</label>
                      <input
                        type="password"
                        required
                        value={regData.password}
                        onChange={(e) => setRegData({ ...regData, password: e.target.value })}
                        className="w-full bg-[#0D1C32] border-none py-4 px-6 text-white font-medium focus:ring-1 focus:ring-[#E9C349]/30 transition-all text-sm"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40">Confirm</label>
                      <input
                        type="password"
                        required
                        value={regData.confirmPassword}
                        onChange={(e) => setRegData({ ...regData, confirmPassword: e.target.value })}
                        className="w-full bg-[#0D1C32] border-none py-4 px-6 text-white font-medium focus:ring-1 focus:ring-[#E9C349]/30 transition-all text-sm"
                      />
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

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-6 bg-[#E9C349] text-[#041329] font-black uppercase tracking-[0.3em] text-xs shadow-2xl hover:brightness-110 active:scale-[0.98] transition-all disabled:opacity-50"
                  >
                    {isLoading ? 'Registrando...' : 'Register Professional'}
                  </button>
                </form>
              )}
            </motion.div>
          </AnimatePresence>

          <div className="mt-16 pt-12 border-t border-white/5 flex flex-col gap-6">
            <button
              onClick={() => router.push(isManager ? '/login?role=doctor' : '/login?role=manager')}
              className="text-[11px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.4em] hover:text-[#E9C349] transition-all flex items-center gap-4 group"
            >
              <div className="w-1 h-1 bg-[#E9C349] group-hover:w-4 transition-all" />
              {isManager ? 'Switch to Medical Access' : 'Switch to Management Access'}
            </button>

            <Link href="/" className="text-[10px] font-black text-[#D6E3FF]/10 hover:text-white transition-all">
              ← Back to Operational Center
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#041329]">
          <div className="w-8 h-8 border-2 border-[#E9C349] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <LoginPageContent />
    </Suspense>
  );
}
