import Link from 'next/link';
import { ArrowLeftRight, ArrowRight } from 'lucide-react';

export function ShiftSwapLink() {
  return (
    <article className="min-w-0 rounded-[2rem] border border-[#eceef0] bg-white p-6 shadow-[0_24px_60px_-36px_rgba(4,19,41,0.45)] dark:border-white/10 dark:bg-[#0d1c32] sm:p-7">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-[#041329] text-[#00dce5] dark:bg-[#00dce5]/10">
            <ArrowLeftRight size={19} />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#76849f] dark:text-[#b9c7e4]">
              Operação
            </p>
            <h2 className="text-xl font-black tracking-tight text-[#041329] dark:text-white">
              Troca de plantão
            </h2>
          </div>
        </div>
        <Link
          href="/shifts/swap"
          aria-label="Abrir troca de plantão"
          className="flex-shrink-0 text-[#047c82] transition hover:text-[#041329] dark:text-[#00dce5] dark:hover:text-white"
        >
          <ArrowRight size={20} />
        </Link>
      </div>
      <p className="mt-5 text-sm font-semibold leading-relaxed text-[#76849f] dark:text-[#b9c7e4]">
        O acesso para solicitar ou acompanhar uma troca fica disponível mesmo sem plantão futuro.
      </p>
      <Link
        href="/shifts/swap"
        className="mt-4 inline-flex min-h-10 items-center gap-2 text-sm font-black text-[#047c82] hover:underline dark:text-[#00dce5]"
      >
        Abrir troca de plantão
        <ArrowRight size={15} />
      </Link>
    </article>
  );
}
