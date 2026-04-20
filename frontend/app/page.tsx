'use client';

import { useState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { BrainCircuit, WifiOff, ShieldCheck, Activity, ArrowRight, PlayCircle, Stethoscope, Menu, X } from 'lucide-react';

export default function Home() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <main className="min-h-[100dvh] bg-[#f7f9fb] dark:bg-[#041329] font-sans selection:bg-[#00dce5]/30 transition-colors duration-300">

      {/* Navbar: Glassmorphism */}
      <nav className="fixed top-0 w-full bg-white/70 dark:bg-[#0d1c32]/70 backdrop-blur-xl z-50 transition-all duration-300">
        <div className="container max-w-7xl mx-auto px-8 h-24 flex justify-between items-center">
          <div className="flex bg-[#041329] dark:bg-white text-white dark:text-[#041329] px-5 py-2.5 rounded-full items-center gap-3 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.15)] dark:shadow-[0_0_20px_rgba(255,255,255,0.1)] transition-colors">
            <Stethoscope size={18} className="text-[#00dce5] dark:text-[#041329]" />
            <span className="font-black tracking-tight text-lg">SL Academy</span>
          </div>

          <div className="hidden md:flex gap-12 text-[#2d3133] dark:text-white font-medium items-center">
            <Link href="#infra" className="hover:text-[#041329] dark:hover:text-[#00dce5] transition-colors relative group">
              Infraestrutura
              <span className="absolute -bottom-1 left-0 w-0 h-0.5 bg-[#E9C349] dark:bg-[#00dce5] transition-all group-hover:w-full"></span>
            </Link>
            <Link href="#compliance" className="hover:text-[#041329] dark:hover:text-[#00dce5] transition-colors relative group">
              Compliance
              <span className="absolute -bottom-1 left-0 w-0 h-0.5 bg-[#E9C349] dark:bg-[#00dce5] transition-all group-hover:w-full"></span>
            </Link>
            <Link href="/login" className="group flex items-center gap-3 bg-[#0d1c32] dark:bg-[#00dce5] text-white dark:text-[#041329] px-8 py-3.5 rounded-full font-bold transition-all shadow-[0_20px_40px_-15px_rgba(4,19,41,0.2)] dark:shadow-[0_0_20px_rgba(0,220,229,0.3)] hover:-translate-y-1">
              Acesso Clínico <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
            </Link>
          </div>

          <button className="md:hidden text-[#041329] dark:text-white" onClick={() => setMobileMenuOpen(true)}>
            <Menu size={28} />
          </button>
        </div>
      </nav>

      {/* Hero Section: Asymmetrical Editorial Layout */}
      <section className="pt-52 pb-32 px-8 container max-w-7xl mx-auto relative">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-16 items-center">

          {/* Left Column: Typography */}
          <div className="lg:col-span-7 relative z-10">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
            >
              <div className="flex items-center gap-3 mb-8">
                <div className="w-2.5 h-2.5 rounded-full bg-[#00dce5] shadow-[0_0_12px_rgba(0,220,229,0.6)] animate-pulse"></div>
                <span className="uppercase tracking-[0.2em] font-bold text-xs text-[#76849f] dark:text-[#b9c7e4]">Sistema Operacional Hospitalar</span>
              </div>

              <h1 className="text-6xl md:text-[5.5rem] font-black text-[#041329] dark:text-white leading-[1.05] tracking-tighter mb-10 transition-colors">
                Educação Médica <br />
                <span className="text-[#00dce5]">Corporativa.</span>
              </h1>

              <p className="text-xl md:text-2xl text-[#44474d] dark:text-slate-300 leading-relaxed max-w-[45ch] mb-8 transition-colors">
                Plataforma completa para hospitais: trilhas de aprendizado, avaliações, indicadores e suporte inteligente com IA.
              </p>

              <div className="flex items-center gap-4 text-sm font-semibold text-[#76849f] dark:text-slate-400 mb-12">
                <span className="flex items-center gap-1"><ShieldCheck size={16} className="text-[#00dce5]" /> Protocolo seguro de dados</span>
                <span className="text-slate-300 dark:text-slate-600">•</span>
                <span className="flex items-center gap-1"><Activity size={16} className="text-[#E9C349]" /> Compatível com RLS</span>
              </div>

              <div className="flex flex-col sm:flex-row gap-6">
                <Link href="/login" className="group flex items-center justify-center gap-3 bg-[#0d1c32] dark:bg-white text-white dark:text-[#041329] px-10 py-5 rounded-[2rem] font-bold text-lg hover:-translate-y-1 transition-all shadow-[0_20px_40px_-15px_rgba(4,19,41,0.2)] dark:shadow-[0_0_30px_rgba(255,255,255,0.15)]">
                  Acesso Médico
                </Link>
                <Link href="/login-gestor" className="group flex items-center justify-center gap-4 px-8 py-5 bg-[#00dce5]/10 dark:bg-white/5 text-[#041329] dark:text-[#00dce5] font-bold text-lg hover:bg-[#00dce5]/20 dark:hover:bg-white/10 rounded-[2rem] transition-colors">
                  Acesso Gestor
                </Link>
              </div>
            </motion.div>
          </div>

          {/* Right Column: Abstract Art / Floating Glass */}
          <div className="lg:col-span-5 relative hidden lg:block">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 1.2, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative w-full aspect-[4/5] bg-gradient-to-br from-[#0d1c32] to-[#1c2a41] dark:from-[#00dce5]/10 dark:to-transparent dark:border dark:border-[#00dce5]/20 rounded-[3rem] shadow-[0_30px_60px_-20px_rgba(4,19,41,0.2)] dark:shadow-[0_0_50px_rgba(0,220,229,0.05)] overflow-hidden"
            >
              {/* Inner glow simulation */}
              <div className="absolute top-0 right-0 w-64 h-64 bg-[#00dce5]/20 rounded-full blur-[100px] pointer-events-none"></div>
              <div className="absolute bottom-0 left-0 w-80 h-80 bg-[#E9C349]/10 rounded-full blur-[120px] pointer-events-none"></div>

              {/* Floating UI Elements inside */}
              <div className="absolute top-12 left-12 right-12 bg-white/10 dark:bg-white/5 backdrop-blur-md rounded-2xl p-6 border border-white/5">
                <div className="flex justify-between items-center mb-4">
                  <div className="w-1/2 h-2 bg-white/20 rounded-full"></div>
                  <div className="w-2.5 h-2.5 bg-[#00dce5] rounded-full shadow-[0_0_10px_#00dce5]"></div>
                </div>
                <div className="w-full h-8 bg-white/10 rounded-lg mb-3"></div>
                <div className="w-3/4 h-8 bg-white/10 rounded-lg"></div>
              </div>

              <div className="absolute bottom-12 right-12 bg-white dark:bg-[#0d1c32] rounded-2xl p-6 shadow-2xl dark:shadow-[0_20px_40px_rgba(0,0,0,0.5)] flex items-center gap-4 border border-transparent dark:border-white/10">
                <div className="bg-[#E9C349]/20 p-3 rounded-full"><Activity className="text-[#E9C349]" size={20} /></div>
                <div>
                  <div className="text-sm font-bold text-[#041329] dark:text-white">Latência Crítica</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">8ms Response</div>
                </div>
              </div>
            </motion.div>
          </div>

        </div>
      </section>

      {/* Asymmetric Bento Grid Section: Protocolos de Elite */}
      <section id="infra" className="py-32 px-8 container max-w-7xl mx-auto">
        <div className="flex flex-col md:flex-row justify-between items-end mb-20 gap-8">
          <div className="max-w-2xl">
            <h2 className="text-5xl font-black text-[#041329] dark:text-white tracking-tighter mb-6 transition-colors">Protocolos de Elite.</h2>
            <p className="text-xl text-[#76849f] dark:text-slate-400 leading-relaxed transition-colors">Módulos de infraestrutura desenhados com a filosofia de Zero-Trust e disponibilidade contínua.</p>
          </div>
        </div>

        {/* Bento Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 auto-rows-[minmax(320px,auto)]">

          {/* Card 1: Span 2 cols */}
          <motion.div
            whileHover={{ y: -8 }}
            className="md:col-span-2 bg-white dark:bg-[#0d1c32] rounded-[2.5rem] p-12 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none relative group overflow-hidden border border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 transition-all duration-500"
          >
            <div className="absolute top-0 right-0 w-1 h-32 bg-gradient-to-b from-[#00dce5] to-transparent opacity-0 group-hover:opacity-100 transition-opacity"></div>
            <div className="bg-[#f7f9fb] dark:bg-[#041329] w-16 h-16 rounded-2xl flex items-center justify-center mb-10 group-hover:scale-110 transition-transform duration-500">
              <BrainCircuit size={28} className="text-[#041329] dark:text-white" />
            </div>
            <h3 className="text-3xl font-black text-[#041329] dark:text-white mb-4 transition-colors">Cognição Aumentada</h3>
            <p className="text-lg text-[#44474d] dark:text-slate-400 max-w-md leading-relaxed transition-colors">
              Redes neurais dedicadas ao mapeamento diagnóstico em tempo real, operando offline e reduzindo a latência de decisão clínica em 40%.
            </p>
          </motion.div>

          {/* Card 2: Span 1 col */}
          <motion.div
            whileHover={{ y: -8 }}
            className="bg-[#041329] dark:bg-[#041329] dark:border dark:border-[#00dce5]/20 rounded-[2.5rem] p-12 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.2)] dark:shadow-[0_0_40px_rgba(0,220,229,0.05)] relative group"
          >
            <div className="bg-white/10 w-16 h-16 rounded-2xl flex items-center justify-center mb-10 group-hover:bg-[#E9C349]/20 transition-colors duration-500">
              <ShieldCheck size={28} className="text-white group-hover:text-[#E9C349] transition-colors" />
            </div>
            <h3 className="text-3xl font-black text-white mb-4">Blindagem SecOps</h3>
            <p className="text-lg text-[#b9c7e4] leading-relaxed">
              Arquitetura de segurança nativa interagindo diretamente com os dispositivos IoT.
            </p>
          </motion.div>

          {/* Card 3: Span 1 */}
          <motion.div
            whileHover={{ y: -8 }}
            className="bg-white dark:bg-[#0d1c32] rounded-[2.5rem] p-12 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none relative group border border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 transition-all duration-500 flex flex-col justify-between"
          >
            <div>
              <div className="bg-[#f7f9fb] dark:bg-[#041329] w-16 h-16 rounded-2xl flex items-center justify-center mb-10 group-hover:scale-110 transition-transform duration-500">
                <WifiOff size={28} className="text-[#041329] dark:text-white" />
              </div>
              <h3 className="text-2xl font-black text-[#041329] dark:text-white mb-4 transition-colors">Sobrevivência Offline</h3>
              <p className="text-lg text-[#44474d] dark:text-slate-400 leading-relaxed transition-colors">
                PWA Resiliente que sincroniza via WebSockets quando a matriz é restabelecida.
              </p>
            </div>
          </motion.div>

          {/* Card 4: Span 2 cols */}
          <motion.div
            whileHover={{ y: -8 }}
            className="md:col-span-2 bg-gradient-to-br from-white to-[#f7f9fb] dark:from-[#0d1c32] dark:to-[#041329] rounded-[2.5rem] p-12 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none relative group flex flex-col lg:flex-row gap-12 items-center border border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 transition-all duration-500"
          >
            <div className="flex-1">
              <div className="flex gap-2 mb-6">
                <span className="bg-[#E9C349] text-[#041329] text-xs font-bold uppercase tracking-widest px-3 py-1 rounded-full">Premium</span>
              </div>
              <h3 className="text-3xl font-black text-[#041329] dark:text-white mb-4 transition-colors">Auditoria de Telemetria</h3>
              <p className="text-lg text-[#44474d] dark:text-slate-400 leading-relaxed mb-8 transition-colors">
                Monitoramento contínuo de procedimentos com indexação automática e marcação de eventos críticos.
              </p>
              <button className="text-[#041329] dark:text-[#00dce5] font-bold flex items-center gap-2 group-hover:text-[#00dce5] dark:group-hover:text-white transition-colors">
                Descobrir o Módulo <ArrowRight size={16} />
              </button>
            </div>

            {/* Abstract visual representation */}
            <div className="w-full lg:w-64 aspect-video bg-white dark:bg-[#041329] rounded-2xl border border-slate-100 dark:border-white/10 shadow-sm dark:shadow-none p-4 relative overflow-hidden flex-shrink-0 transition-colors">
              <div className="absolute bottom-0 left-0 w-full h-1/2 bg-gradient-to-t from-white to-transparent dark:from-[#041329] dark:to-transparent z-10 transition-colors"></div>
              <div className="w-full h-full flex items-end gap-2 relative z-0">
                <motion.div animate={{ height: ["40%", "70%", "50%"] }} transition={{ duration: 2, repeat: Infinity }} className="w-1/4 bg-[#00dce5] rounded-t-sm"></motion.div>
                <motion.div animate={{ height: ["60%", "30%", "80%"] }} transition={{ duration: 2.5, repeat: Infinity }} className="w-1/4 bg-[#041329] dark:bg-slate-700 rounded-t-sm"></motion.div>
                <motion.div animate={{ height: ["80%", "40%", "90%"] }} transition={{ duration: 1.8, repeat: Infinity }} className="w-1/4 bg-[#E9C349] rounded-t-sm"></motion.div>
                <motion.div animate={{ height: ["30%", "60%", "40%"] }} transition={{ duration: 2.2, repeat: Infinity }} className="w-1/4 bg-slate-300 dark:bg-white/20 rounded-t-sm"></motion.div>
              </div>
            </div>
          </motion.div>

        </div>
      </section>

      {/* Footer Area */}
      <footer className="bg-[#041329] dark:bg-[#020814] pt-24 pb-12 px-8 rounded-t-[4rem] mt-20 transition-colors duration-300">
        <div className="container max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-start gap-16 border-b border-white/10 pb-16 mb-12">
          <div className="max-w-md">
            <div className="flex items-center gap-3 mb-8">
              <Stethoscope size={24} className="text-[#00dce5]" />
              <span className="font-black tracking-tight text-2xl text-white">SL Academy</span>
            </div>
            <p className="text-[#76849f] text-lg leading-relaxed">
              Onde a tecnologia encontra a ética médica, nasce a excelência. Não educamos apenas cirurgiões; refinamos o futuro da saúde.
            </p>
          </div>
          <div className="flex gap-16">
            <div>
              <h4 className="text-white font-bold mb-6 uppercase tracking-wider text-sm">Plataforma</h4>
              <ul className="space-y-4 text-[#76849f]">
                <li><Link href="#infra" className="hover:text-white transition-colors">Cognição API</Link></li>
                <li><Link href="#infra" className="hover:text-white transition-colors">SecOps</Link></li>
                <li><Link href="#infra" className="hover:text-white transition-colors">PWA Offline</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="text-white font-bold mb-6 uppercase tracking-wider text-sm">Compliance</h4>
              <ul className="space-y-4 text-[#76849f]">
                <li><Link href="#" className="hover:text-white transition-colors">Privacidade</Link></li>
                <li><Link href="#" className="hover:text-white transition-colors">Termos</Link></li>
                <li><Link href="#" className="hover:text-white transition-colors">Segurança T4</Link></li>
              </ul>
            </div>
          </div>
        </div>
        <div className="container max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-center text-[#76849f] text-sm">
          <p>© 2026 SL Academy. Educação Médica Contínua.</p>
          <p className="mt-4 md:mt-0 font-medium">Desenvolvido com tolerância zero a falhas.</p>
        </div>
      </footer>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#041329]/95 backdrop-blur-md z-[100] flex flex-col items-center justify-center"
          >
            <button onClick={() => setMobileMenuOpen(false)} className="absolute top-8 right-8 text-white p-2">
              <X size={32} />
            </button>
            <div className="flex flex-col gap-10 text-center text-3xl font-black text-white">
              <Link onClick={() => setMobileMenuOpen(false)} href="#infra" className="hover:text-[#00dce5] transition-colors">Infraestrutura</Link>
              <Link onClick={() => setMobileMenuOpen(false)} href="#compliance" className="hover:text-[#00dce5] transition-colors">Compliance</Link>
              <div className="w-12 h-1 bg-white/20 mx-auto my-4 rounded-full"></div>
              <Link onClick={() => setMobileMenuOpen(false)} href="/login" className="text-[#E9C349]">Acesso Clínico</Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
