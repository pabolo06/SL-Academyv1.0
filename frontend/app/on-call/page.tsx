'use client';

import { useCallback, useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { onCallApi, formatPhone, whatsappLink } from '@/lib/api';
import { OnCallAssignment, OnCallNowResponse, OnCallRosterResponse } from '@/types';
import { AlertCircle, Phone, MessageCircle, Clock, RefreshCw, CalendarDays } from 'lucide-react';

/**
 * Quem está de sobreaviso agora, por especialidade, com o telefone a um toque.
 *
 * A tela é otimizada para o pior cenário: plantonista no meio da madrugada
 * precisando do pediatra. Por isso o número aparece por extenso e os botões de
 * ligar e WhatsApp vêm antes de qualquer outra informação.
 */

const REFRESH_INTERVAL_MS = 60_000;
const UPCOMING_DAYS = 7;

function formatPeriod(assignment: OnCallAssignment, timeZone: string): string {
  const opts: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  };
  const start = new Date(assignment.starts_at).toLocaleString('pt-BR', opts);
  const end = new Date(assignment.ends_at).toLocaleString('pt-BR', opts);
  return `${start} → ${end}`;
}

function ContactCard({ assignment, timeZone }: { assignment: OnCallAssignment; timeZone: string }) {
  return (
    <div className="bg-white dark:bg-[#0d1c32] rounded-3xl p-6 border border-transparent dark:border-white/5 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.04)]">
      <div className="flex flex-col lg:flex-row lg:items-center gap-6">
        <div className="flex-1 space-y-1">
          <h3 className="text-xl font-black text-[#041329] dark:text-white tracking-tighter">
            {assignment.contact_name}
          </h3>
          {assignment.contact_is_active === false && (
            <p className="text-sm font-bold text-amber-800 dark:text-amber-300">
              Contato inativo. Confirme a cobertura com a gestão.
            </p>
          )}
          <p className="text-2xl font-black text-[#00dce5] tracking-tight">
            {formatPhone(assignment.phone)}
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2">
            <span className="flex items-center gap-2 text-[11px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
              <Clock size={12} className="text-[#E9C349]" />
              {formatPeriod(assignment, timeZone)}
            </span>
            {assignment.crm && (
              <span className="text-[11px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
                {assignment.crm}
              </span>
            )}
          </div>
          {assignment.notes && (
            <p className="text-sm font-medium text-[#76849f] dark:text-slate-400 pt-2">
              {assignment.notes}
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <a
            href={`tel:${assignment.phone}`}
            className="flex items-center justify-center gap-3 px-8 py-4 bg-[#00dce5] text-[#041329] text-[11px] font-black uppercase tracking-widest rounded-2xl hover:bg-[#3FF5FF] transition-all"
          >
            <Phone size={16} strokeWidth={3} />
            Ligar
          </a>
          <a
            href={whatsappLink(assignment.phone)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-3 px-8 py-4 bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white text-[11px] font-black uppercase tracking-widest rounded-2xl border border-[#e2e8f0] dark:border-white/5 hover:border-[#00dce5]/40 transition-all"
          >
            <MessageCircle size={16} strokeWidth={3} />
            WhatsApp
          </a>
        </div>
      </div>
    </div>
  );
}

export default function OnCallPage() {
  const [now, setNow] = useState<OnCallNowResponse | null>(null);
  const [roster, setRoster] = useState<OnCallRosterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const start = new Date();
      const end = new Date(start.getTime() + UPCOMING_DAYS * 24 * 60 * 60 * 1000);
      const [nowData, rosterData] = await Promise.all([
        onCallApi.getNow(),
        onCallApi.getRoster(start.toISOString(), end.toISOString()),
      ]);
      setNow(nowData);
      setRoster(rosterData);
      setError('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar o sobreaviso');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // Recarrega sozinho: o plantonista deixa a aba aberta a noite toda e a
    // virada de período não pode exigir F5.
    const timer = setInterval(() => load(false), REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const timeZone = now?.timezone || 'America/Sao_Paulo';
  const currentIds = new Set(
    (now?.specialties || []).flatMap((s) => s.on_call.map((a) => a.id))
  );
  const upcoming = (roster?.assignments || []).filter((a) => !currentIds.has(a.id));

  return (
    <DashboardLayout>
      <div className="max-w-5xl mx-auto space-y-10 pb-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <h1 className="text-4xl sm:text-5xl font-black text-[#041329] dark:text-white tracking-tighter">
              Sobreaviso
            </h1>
            <p className="mt-2 text-sm font-semibold text-[#44474d] dark:text-slate-300 max-w-2xl">
              Escala da equipe médica de apoio. Toque em Ligar para falar direto com o
              especialista de plantão.
            </p>
          </div>
          <button
            onClick={() => load()}
            className="flex items-center gap-3 px-6 py-3 bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 rounded-2xl text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest hover:border-[#00dce5]/40 transition-all"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Atualizar
          </button>
        </div>

        {error && (
          <div className="bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 p-6 rounded-3xl flex items-center gap-4">
            <AlertCircle size={20} className="text-[#ba1a1a]" />
            <span className="text-sm font-black text-[#041329] dark:text-white">{error}</span>
          </div>
        )}

        {loading && !now ? (
          <div className="space-y-4">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-40 bg-white dark:bg-[#0d1c32] rounded-3xl animate-pulse border border-transparent dark:border-white/5"
              />
            ))}
          </div>
        ) : !now || now.specialties.length === 0 ? (
          <div className="bg-white dark:bg-[#0d1c32] rounded-[3rem] p-24 text-center border border-transparent dark:border-white/5">
            <Phone size={32} className="text-[#76849f] mx-auto mb-6" />
            <h3 className="text-xl font-black text-[#041329] dark:text-white tracking-tighter mb-2">
              Nenhuma especialidade cadastrada
            </h3>
            <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400">
              A gestão ainda não configurou a escala de sobreaviso deste hospital.
            </p>
          </div>
        ) : (
          <div className="space-y-8">
            {now.specialties.map((entry) => (
              <div key={entry.specialty_id} className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-1.5 h-5 bg-[#E9C349]" />
                  <h2 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-[0.25em]">
                    {entry.specialty_name}
                  </h2>
                  {entry.specialty_is_active === false && (
                    <span className="text-sm font-bold text-amber-800 dark:text-amber-300">
                      Especialidade inativa
                    </span>
                  )}
                </div>

                {entry.on_call.length === 0 ? (
                  <div className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 border border-dashed border-[#e2e8f0] dark:border-white/10">
                    <p className="text-sm font-bold text-[#76849f] dark:text-slate-400">
                      Ninguém de sobreaviso neste momento.
                    </p>
                  </div>
                ) : (
                  entry.on_call.map((assignment) => (
                    <ContactCard
                      key={assignment.id}
                      assignment={assignment}
                      timeZone={timeZone}
                    />
                  ))
                )}
              </div>
            ))}
          </div>
        )}

        {upcoming.length > 0 && (
          <div className="space-y-4 pt-6">
            <div className="flex items-center gap-3 border-b border-[#f2f4f6] dark:border-white/5 pb-4">
              <CalendarDays size={16} className="text-[#00dce5]" />
              <h2 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-[0.25em]">
                Próximos {UPCOMING_DAYS} dias
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {upcoming.map((assignment) => (
                <div
                  key={assignment.id}
                  className="bg-white dark:bg-[#0d1c32] rounded-2xl px-6 py-4 border border-transparent dark:border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <span className="text-[10px] font-black text-[#E9C349] uppercase tracking-widest">
                      {assignment.specialty_name}
                    </span>
                    {assignment.specialty_is_active === false && (
                      <p className="text-sm font-bold text-amber-800 dark:text-amber-300">Especialidade inativa</p>
                    )}
                    <p className="text-base font-black text-[#041329] dark:text-white tracking-tight">
                      {assignment.contact_name}
                    </p>
                    {assignment.contact_is_active === false && (
                      <p className="text-sm font-bold text-amber-800 dark:text-amber-300">Contato inativo</p>
                    )}
                  </div>
                  <span className="text-[11px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
                    {formatPeriod(assignment, timeZone)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
