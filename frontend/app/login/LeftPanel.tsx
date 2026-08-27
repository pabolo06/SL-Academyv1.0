import { Stethoscope, ShieldCheck, Activity, CheckCircle2 } from 'lucide-react';

const FEATURES = [
  { icon: ShieldCheck, title: 'Compliance SHA-512', color: 'text-[#C41E3A]' },
  { icon: Activity, title: 'Biometria Cognitiva', color: 'text-[#E9C349]' },
  { icon: CheckCircle2, title: 'SLA Tier 4', color: 'text-white' },
] as const;

export function LeftPanel() {
  return (
    <div className="oslo-login-aside hidden lg:flex lg:w-[45%] flex-col justify-between p-20 bg-[#0A192F] relative overflow-hidden border-r border-white/5">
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
          {FEATURES.map((item, idx) => (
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
  );
}
