'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  BadgeCheck,
  BookOpenCheck,
  CalendarDays,
  ClipboardCheck,
  GraduationCap,
  Building2,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';

const capabilities = [
  {
    icon: BookOpenCheck,
    title: 'Trilhas que chegam à rotina',
    text: 'Organize treinamentos obrigatórios, aulas e avaliações por equipe, setor e função.',
  },
  {
    icon: UsersRound,
    title: 'Acompanhamento por equipe',
    text: 'Transforme adesão, atrasos e dúvidas em uma visão prática para quem gerencia a operação.',
  },
  {
    icon: CalendarDays,
    title: 'Educação conectada à escala',
    text: 'Visualize a agenda de trabalho junto das exigências educacionais de cada profissional.',
  },
];

const managerItems = [
  'Prioridades educacionais por equipe',
  'Campanhas obrigatórias com prazo e acompanhamento',
  'Intervenções registradas para corrigir riscos',
];

const doctorItems = [
  'Próximas ações e trilhas atribuídas',
  'Escala e trocas de plantão em um único fluxo',
  'Dúvidas acompanhadas no contexto da aula',
];

function ProductPreview() {
  return (
    <div className="border border-slate-200 bg-white p-3 shadow-2xl shadow-slate-950/10 dark:border-white/10 dark:bg-[#10233d]">
      <div className="flex items-center justify-between border-b border-slate-200 px-3 pb-3 dark:border-white/10">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 bg-emerald-500" />
          <span className="text-xs font-black uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">Cockpit operacional</span>
        </div>
        <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Hoje</span>
      </div>
      <div className="grid gap-3 p-3 sm:grid-cols-[1.15fr_.85fr]">
        <section className="border border-slate-200 p-4 dark:border-white/10">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Equipe em atenção</p>
          <div className="mt-4 flex items-start justify-between gap-3">
            <div>
              <p className="text-lg font-black text-slate-950 dark:text-white">Pronto Atendimento</p>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Trilha de segurança com prazo próximo</p>
            </div>
            <span className="border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-black text-amber-900 dark:border-amber-300/40 dark:bg-amber-300/10 dark:text-amber-200">Atenção</span>
          </div>
          <div className="mt-5 h-2 bg-slate-100 dark:bg-white/10">
            <div className="h-full w-[72%] bg-teal-600 dark:bg-teal-300" />
          </div>
          <div className="mt-2 flex justify-between text-xs font-semibold text-slate-500 dark:text-slate-400"><span>Conclusão da trilha</span><span>72%</span></div>
        </section>
        <section className="border border-slate-200 p-4 dark:border-white/10">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Próxima ação</p>
          <p className="mt-4 text-base font-black text-slate-950 dark:text-white">Revisar profissionais com prazo vencendo</p>
          <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">Acompanhe quem ainda precisa concluir a trilha obrigatória.</p>
          <div className="mt-5 inline-flex items-center gap-2 border border-slate-300 px-3 py-2 text-xs font-black text-slate-800 dark:border-white/20 dark:text-white">
            Abrir equipe <ArrowRight size={14} />
          </div>
        </section>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <main className="min-h-screen bg-[#f4f6f3] text-slate-950 selection:bg-emerald-200">
      <nav className="border-b border-slate-200 bg-[#f4f6f3]/95">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-5 sm:px-8">
          <Link href="/" className="flex items-center gap-3 font-black text-slate-950">
            <span className="grid h-10 w-10 place-items-center bg-emerald-700 text-white"><Building2 size={21} /></span>
            <span className="text-lg">SL Academy</span>
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/login" className="hidden px-3 py-2 text-sm font-bold text-slate-700 hover:text-emerald-800 sm:inline-flex">Acesso médico</Link>
            <Link href="/login-gestor" className="inline-flex items-center gap-2 bg-slate-950 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800">
              Acesso gestor <ArrowRight size={16} />
            </Link>
          </div>
        </div>
      </nav>

      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-7xl gap-12 px-5 py-16 sm:px-8 lg:grid-cols-[.92fr_1.08fr] lg:items-center lg:py-24">
          <div>
            <p className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-emerald-800"><BadgeCheck size={15} /> Educação hospitalar operacional</p>
            <h1 className="mt-6 max-w-xl text-5xl font-black leading-[1.02] tracking-normal text-slate-950 sm:text-6xl">SL Academy</h1>
            <p className="mt-5 max-w-xl text-2xl font-bold leading-tight text-emerald-800">Treinamento clínico que acompanha a rotina de cada equipe.</p>
            <p className="mt-6 max-w-xl text-lg leading-8 text-slate-600">Uma plataforma para organizar trilhas, campanhas obrigatórias, escala, dúvidas e acompanhamento educacional sem separar aprendizado da operação hospitalar.</p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <Link href="/login-gestor" className="inline-flex items-center justify-center gap-2 bg-emerald-700 px-5 py-3.5 text-sm font-black text-white hover:bg-emerald-800">Entrar como gestor <ArrowRight size={16} /></Link>
              <Link href="/login" className="inline-flex items-center justify-center gap-2 border border-slate-300 px-5 py-3.5 text-sm font-black text-slate-800 hover:bg-slate-50">Entrar como médico</Link>
            </div>
          </div>
          <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
            <ProductPreview />
          </motion.div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-16 sm:px-8 lg:py-24">
        <div className="max-w-2xl">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-800">O que a operação precisa</p>
          <h2 className="mt-4 text-3xl font-black leading-tight text-slate-950 sm:text-4xl">Educação que pode ser acompanhada, priorizada e executada.</h2>
        </div>
        <div className="mt-10 grid gap-px border border-slate-200 bg-slate-200 md:grid-cols-3">
          {capabilities.map(({ icon: Icon, title, text }) => (
            <article key={title} className="bg-[#f4f6f3] p-6 sm:p-8">
              <Icon size={24} className="text-emerald-700" />
              <h3 className="mt-8 text-xl font-black text-slate-950">{title}</h3>
              <p className="mt-3 text-sm leading-7 text-slate-600">{text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="bg-slate-950 py-16 text-white lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-10 px-5 sm:px-8 lg:grid-cols-2">
          <article className="border border-white/15 p-7 sm:p-9">
            <div className="flex items-center gap-3 text-amber-300"><ClipboardCheck size={22} /><p className="text-xs font-black uppercase tracking-[0.18em]">Para gestores</p></div>
            <h2 className="mt-6 text-3xl font-black">Decisão educacional com contexto operacional.</h2>
            <ul className="mt-7 space-y-4 text-sm leading-6 text-slate-300">
              {managerItems.map((item) => <li key={item} className="flex gap-3"><ShieldCheck size={16} className="mt-1 shrink-0 text-amber-300" />{item}</li>)}
            </ul>
            <Link href="/login-gestor" className="mt-9 inline-flex items-center gap-2 text-sm font-black text-amber-300 hover:text-amber-200">Acessar painel gerencial <ArrowRight size={16} /></Link>
          </article>
          <article className="border border-white/15 p-7 sm:p-9">
            <div className="flex items-center gap-3 text-teal-300"><GraduationCap size={22} /><p className="text-xs font-black uppercase tracking-[0.18em]">Para médicos</p></div>
            <h2 className="mt-6 text-3xl font-black">Uma jornada objetiva para a prática diária.</h2>
            <ul className="mt-7 space-y-4 text-sm leading-6 text-slate-300">
              {doctorItems.map((item) => <li key={item} className="flex gap-3"><ShieldCheck size={16} className="mt-1 shrink-0 text-teal-300" />{item}</li>)}
            </ul>
            <Link href="/login" className="mt-9 inline-flex items-center gap-2 text-sm font-black text-teal-300 hover:text-teal-200">Acessar área médica <ArrowRight size={16} /></Link>
          </article>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-[#f4f6f3]">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-5 py-10 text-sm text-slate-600 sm:px-8 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-2 font-black text-slate-950"><Building2 size={18} className="text-emerald-700" /> SL Academy</div>
          <p>Educação hospitalar conectada à operação.</p>
        </div>
      </footer>
    </main>
  );
}
