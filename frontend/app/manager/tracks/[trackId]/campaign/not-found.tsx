import Link from 'next/link';
import { ArrowLeft, SearchX } from 'lucide-react';

export default function CampaignEditorNotFound() {
  return (
    <div className="mx-auto max-w-2xl border border-white/10 bg-[#0D1C32] p-8 text-center">
      <SearchX size={28} className="mx-auto mb-4 text-[#E9C349]" />
      <h2 className="text-sm font-black uppercase tracking-widest text-white">Trilha não encontrada</h2>
      <p className="mt-3 text-sm text-[#D6E3FF]/55">Não há uma trilha disponível para configurar neste endereço.</p>
      <Link
        href="/manager/tracks"
        className="mt-6 inline-flex items-center gap-2 border border-white/15 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-white hover:border-[#E9C349]/60"
      >
        <ArrowLeft size={14} /> Voltar ao catálogo
      </Link>
    </div>
  );
}
