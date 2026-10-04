'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { BookOpen, CheckCircle2, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useAuth } from '@/lib/hooks/useAuth';
import { getReleaseHistory, type SystemRelease } from '@/lib/release';

type GuidancePanel = 'release' | 'tutorial' | null;

type TutorialStep = {
  title: string;
  description: string;
  href: string;
  action: string;
};

const PUBLIC_ROUTES = ['/', '/login', '/login-gestor', '/privacy', '/terms', '/auth/accept-invite'];

function storageKey(prefix: string, userId: string, version: string): string {
  return `sl-academy:${prefix}:${userId}:${version}`;
}

function releaseDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' }).format(new Date(`${value}T12:00:00`));
}

function isGuidanceRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return !PUBLIC_ROUTES.some((route) => pathname === route || (route !== '/' && pathname.startsWith(`${route}/`)));
}

function DismissOption({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex max-w-xs cursor-pointer items-start gap-2 text-xs font-medium leading-5 text-slate-600 dark:text-slate-300">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-4 w-4 accent-teal-700"
      />
      Não mostrar novamente até a próxima atualização
    </label>
  );
}

function ReleaseContent({ release, onClose, hideAgain, onHideAgainChange }: {
  release: SystemRelease;
  onClose: () => void;
  hideAgain: boolean;
  onHideAgainChange: (checked: boolean) => void;
}) {
  return (
    <>
      <div className="border-b border-slate-200 px-6 py-5 dark:border-white/10">
        <div className="flex items-start justify-between gap-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700 dark:text-teal-300">Atualização do sistema</p>
            <h2 className="mt-2 text-xl font-black text-slate-950 dark:text-white">{release.title}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">{release.summary}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar novidades" className="grid h-9 w-9 shrink-0 place-items-center text-slate-500 hover:bg-slate-100 hover:text-slate-950 dark:hover:bg-white/10 dark:hover:text-white">
            <X size={18} />
          </button>
        </div>
      </div>
      <div className="max-h-[58vh] space-y-6 overflow-y-auto px-6 py-6">
        {release.notes.map((group) => (
          <section key={group.category}>
            <h3 className="text-sm font-black text-slate-950 dark:text-white">{group.category}</h3>
            <ul className="mt-3 space-y-2">
              {group.items.map((item) => (
                <li key={item} className="flex gap-3 text-sm leading-6 text-slate-600 dark:text-slate-300">
                  <CheckCircle2 size={16} className="mt-1 shrink-0 text-teal-600 dark:text-teal-300" />
                  {item}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 dark:border-white/10">
        <div>
          <DismissOption checked={hideAgain} onChange={onHideAgainChange} />
          <span className="mt-1 block text-xs font-semibold text-slate-500 dark:text-slate-400">Versão {release.version} · {releaseDate(release.publishedAt)}</span>
        </div>
        <button type="button" onClick={onClose} className="bg-teal-700 px-4 py-2 text-sm font-bold text-white hover:bg-teal-800 dark:bg-teal-300 dark:text-slate-950 dark:hover:bg-teal-200">
          Entendi
        </button>
      </div>
    </>
  );
}

function TutorialContent({ steps, stepIndex, onBack, onNext, onOpenStep, onClose, hideAgain, onHideAgainChange }: {
  steps: TutorialStep[];
  stepIndex: number;
  onBack: () => void;
  onNext: () => void;
  onOpenStep: (href: string) => void;
  onClose: () => void;
  hideAgain: boolean;
  onHideAgainChange: (checked: boolean) => void;
}) {
  const step = steps[stepIndex];
  const isLastStep = stepIndex === steps.length - 1;

  return (
    <>
      <div className="border-b border-slate-200 px-6 py-5 dark:border-white/10">
        <div className="flex items-start justify-between gap-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">Guia rápido</p>
            <h2 className="mt-2 text-xl font-black text-slate-950 dark:text-white">Como usar o SL Academy</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar guia rápido" className="grid h-9 w-9 shrink-0 place-items-center text-slate-500 hover:bg-slate-100 hover:text-slate-950 dark:hover:bg-white/10 dark:hover:text-white">
            <X size={18} />
          </button>
        </div>
      </div>
      <div className="px-6 py-7">
        <div className="flex gap-2" aria-label={`Etapa ${stepIndex + 1} de ${steps.length}`}>
          {steps.map((item, index) => (
            <span key={item.title} className={`h-1.5 flex-1 ${index <= stepIndex ? 'bg-amber-500' : 'bg-slate-200 dark:bg-white/10'}`} />
          ))}
        </div>
        <p className="mt-6 text-xs font-bold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">Etapa {stepIndex + 1} de {steps.length}</p>
        <h3 className="mt-2 text-2xl font-black text-slate-950 dark:text-white">{step.title}</h3>
        <p className="mt-3 max-w-lg text-sm leading-7 text-slate-600 dark:text-slate-300">{step.description}</p>
        <button type="button" onClick={() => onOpenStep(step.href)} className="mt-6 inline-flex items-center gap-2 border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50 dark:border-white/20 dark:text-white dark:hover:bg-white/10">
          <BookOpen size={16} />
          {step.action}
        </button>
      </div>
      <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 dark:border-white/10">
        <div className="space-y-2">
          <DismissOption checked={hideAgain} onChange={onHideAgainChange} />
          <button type="button" onClick={onBack} disabled={stepIndex === 0} className="inline-flex items-center gap-1 px-2 py-2 text-sm font-bold text-slate-600 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:text-white">
            <ChevronLeft size={16} /> Anterior
          </button>
        </div>
        <button type="button" onClick={isLastStep ? onClose : onNext} className="inline-flex items-center gap-1 bg-slate-950 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800 dark:bg-amber-300 dark:text-slate-950 dark:hover:bg-amber-200">
          {isLastStep ? 'Concluir guia' : 'Próxima'} {!isLastStep && <ChevronRight size={16} />}
        </button>
      </div>
    </>
  );
}

export function SystemGuidance() {
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();
  const [activePanel, setActivePanel] = useState<GuidancePanel>(null);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [hideAgain, setHideAgain] = useState(false);
  const promptedSessionRef = useRef<string | null>(null);
  const availableReleases = useMemo(() => getReleaseHistory(user?.role), [user?.role]);
  const currentRelease = availableReleases[0];

  const tutorialSteps = useMemo<TutorialStep[]>(() => {
    if (user?.role === 'manager') {
      return [
        { title: 'Comece pela prioridade do dia', description: 'O cockpit organiza riscos educacionais, intervenções e pendências que precisam de decisão do gestor.', href: '/manager/cockpit', action: 'Abrir cockpit' },
        { title: 'Organize a operação por equipe', description: 'Cadastre setores, mantenha equipes e vincule profissionais para que o acompanhamento represente a realidade do hospital.', href: '/manager/users', action: 'Abrir equipe hospitalar' },
        { title: 'Acompanhe a execução das trilhas', description: 'Crie trilhas e campanhas obrigatórias, acompanhe prazos e use intervenções quando houver risco ou atraso.', href: '/manager/tracks', action: 'Abrir trilhas' },
        { title: 'Conecte educação e rotina', description: 'Use escala, trocas de plantão e central de dúvidas para tratar o que impacta a operação de cada equipe.', href: '/manager/schedule', action: 'Abrir escala operacional' },
      ];
    }
    return [
      { title: 'Veja sua próxima ação', description: 'O dashboard reúne atividades obrigatórias, pendências e o que precisa ser resolvido primeiro.', href: '/dashboard', action: 'Abrir dashboard' },
      { title: 'Conclua suas trilhas', description: 'Acesse as trilhas atribuídas, avance pelas aulas e acompanhe seu progresso no mesmo lugar.', href: '/tracks', action: 'Abrir trilhas' },
      { title: 'Consulte sua escala', description: 'Confira plantões, contexto da equipe e trocas disponíveis antes da sua próxima jornada.', href: '/shifts', action: 'Abrir escala' },
      { title: 'Registre dúvidas no contexto certo', description: 'Envie dúvidas ligadas às aulas para receber acompanhamento e manter o aprendizado conectado à prática.', href: '/doubts', action: 'Abrir dúvidas' },
    ];
  }, [user?.role]);

  useEffect(() => {
    if (!user || !currentRelease || !isGuidanceRoute(pathname)) {
      setActivePanel(null);
      if (!user) promptedSessionRef.current = null;
      return;
    }
    const promptKey = `${user.id}:${currentRelease.version}`;
    if (promptedSessionRef.current === promptKey) return;
    promptedSessionRef.current = promptKey;
    const releaseSeen = localStorage.getItem(storageKey('release', user.id, currentRelease.version));
    const tutorialSeen = localStorage.getItem(storageKey('tutorial', user.id, currentRelease.version));
    setHideAgain(false);
    if (!releaseSeen) setActivePanel('release');
    else if (!tutorialSeen) setActivePanel('tutorial');
  }, [currentRelease, pathname, user]);

  useEffect(() => {
    const openRelease = () => {
      setHideAgain(false);
      setActivePanel('release');
    };
    const openTutorial = () => {
      setTutorialStep(0);
      setHideAgain(false);
      setActivePanel('tutorial');
    };
    window.addEventListener('sl-academy:open-release-notes', openRelease);
    window.addEventListener('sl-academy:open-tutorial', openTutorial);
    return () => {
      window.removeEventListener('sl-academy:open-release-notes', openRelease);
      window.removeEventListener('sl-academy:open-tutorial', openTutorial);
    };
  }, []);

  const closePanel = () => {
    if (user && currentRelease && activePanel === 'release') {
      if (hideAgain) {
        localStorage.setItem(storageKey('release', user.id, currentRelease.version), 'dismissed');
      }
      if (!localStorage.getItem(storageKey('tutorial', user.id, currentRelease.version))) {
        setTutorialStep(0);
        setHideAgain(false);
        setActivePanel('tutorial');
        return;
      }
    }
    if (user && currentRelease && activePanel === 'tutorial' && hideAgain) {
      localStorage.setItem(storageKey('tutorial', user.id, currentRelease.version), 'dismissed');
    }
    setHideAgain(false);
    setActivePanel(null);
  };

  const openTutorialStep = (href: string) => {
    if (user && currentRelease && hideAgain) {
      localStorage.setItem(storageKey('tutorial', user.id, currentRelease.version), 'dismissed');
    }
    setHideAgain(false);
    setActivePanel(null);
    router.push(href);
  };

  if (!user || !activePanel || !currentRelease) return null;

  return (
    <div className="fixed inset-0 z-[100] grid justify-items-center items-start overflow-y-auto sm:items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-xl overflow-hidden bg-white shadow-2xl dark:bg-[#0d1c32]">
        {activePanel === 'release' ? (
          <ReleaseContent
            release={currentRelease}
            onClose={closePanel}
            hideAgain={hideAgain}
            onHideAgainChange={setHideAgain}
          />
        ) : (
          <TutorialContent
            steps={tutorialSteps}
            stepIndex={tutorialStep}
            onBack={() => setTutorialStep((current) => Math.max(0, current - 1))}
            onNext={() => setTutorialStep((current) => Math.min(tutorialSteps.length - 1, current + 1))}
            onOpenStep={openTutorialStep}
            onClose={closePanel}
            hideAgain={hideAgain}
            onHideAgainChange={setHideAgain}
          />
        )}
      </div>
      <span className="sr-only">{availableReleases.length} versões disponíveis</span>
    </div>
  );
}
