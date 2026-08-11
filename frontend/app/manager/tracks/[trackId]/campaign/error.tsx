'use client';

import { AlertTriangle, RefreshCw } from 'lucide-react';

export default function CampaignEditorError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-2xl border border-[#C41E3A]/40 bg-[#0D1C32] p-8 text-center">
      <AlertTriangle size={28} className="mx-auto mb-4 text-[#F06B82]" />
      <h2 className="text-sm font-black uppercase tracking-widest text-white">Editor indisponível</h2>
      <p className="mt-3 text-sm text-[#D6E3FF]/55">Não foi possível carregar a configuração desta campanha.</p>
      <button
        type="button"
        onClick={reset}
        className="mt-6 inline-flex items-center gap-2 border border-white/15 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-white hover:border-[#E9C349]/60"
      >
        <RefreshCw size={14} /> Tentar novamente
      </button>
    </div>
  );
}
