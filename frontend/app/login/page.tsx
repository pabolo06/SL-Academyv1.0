'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Stethoscope, Lock } from 'lucide-react';
import { LoginForm } from './LoginForm';
import { LeftPanel } from './LeftPanel';
import { useAuthFlow } from './useAuthFlow';

const SPINNER = <div className="min-h-screen flex items-center justify-center bg-[#041329]"><div className="w-8 h-8 border-2 border-[#E9C349] border-t-transparent rounded-full animate-spin" /></div>;

function LoginPageContent() {
  const { login, loading, error, status } = useAuthFlow();

  return (
    <div className="min-h-screen flex bg-[#041329] selection:bg-[#E9C349]/30" data-login-status={status}>
      <LeftPanel />
      <div className="flex-1 flex flex-col items-center justify-center px-6 lg:px-20 relative p-12 bg-[#041329]">
        <div className="w-full max-w-md">
          <div className="flex justify-center mb-16 lg:hidden"><Stethoscope className="text-[#E9C349]" size={40} /></div>
          <div className="mb-12">
            <h1 className="text-3xl font-black text-white tracking-tighter uppercase mb-3">Portal do Médico</h1>
            <div className="h-1 w-12 bg-[#E9C349] mb-6" />
            <p className="text-[#D6E3FF]/40 font-bold uppercase tracking-widest text-[10px]">
              Insira suas credenciais de acesso
            </p>
          </div>
          <motion.div initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.2 }}>
            {error && <div role="alert" aria-live="polite" className="mb-8 p-5 bg-[#C41E3A]/10 border-l-4 border-[#C41E3A] flex gap-4 items-center"><Lock className="text-[#C41E3A]" size={16} /><p className="text-xs font-bold text-[#D6E3FF]">{error}</p></div>}
            <LoginForm loading={loading} onSubmit={login} />
          </motion.div>
          <div className="mt-16 pt-12 border-t border-white/5">
            <Link href="/" className="text-[10px] font-black text-[#D6E3FF]/10 hover:text-white transition-all">← Back to Operational Center</Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return <Suspense fallback={SPINNER}><LoginPageContent /></Suspense>;
}
