'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CalendarPlus, Check, Copy, ExternalLink, Loader, Trash2 } from 'lucide-react';
import { calendarFeedApi, CalendarSubscriptionStatus } from '@/lib/api';

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

const CALENDAR_NAME = 'Meus plantões';

/**
 * Deep links that hand the feed straight to each calendar, instead of leaving the
 * doctor with a raw .ics URL. Opening that URL on Windows downloads the file and
 * hands it to Outlook, which is why "the link only goes to Outlook".
 *
 * Google and Outlook subscribe by URL over https; Apple Calendar and most desktop
 * clients register the `webcal:` scheme, which is the same URL with another
 * protocol. All three keep polling, so the schedule stays in sync.
 */
function subscriptionTargets(feedUrl: string) {
  const encoded = encodeURIComponent(feedUrl);
  return {
    google: `https://calendar.google.com/calendar/r?cid=${encoded}`,
    outlook:
      'https://outlook.live.com/calendar/0/addfromweb?' +
      `url=${encoded}&name=${encodeURIComponent(CALENDAR_NAME)}`,
    webcal: feedUrl.replace(/^https?:/, 'webcal:'),
  };
}

function formatDateTime(value?: string) {
  if (!value) return null;
  return new Date(value).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CalendarSubscriptionCard() {
  const [status, setStatus] = useState<CalendarSubscriptionStatus | null>(null);
  // The URL only exists in memory, right after issuing: the backend stores a hash
  // and can never show it again.
  const [freshUrl, setFreshUrl] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await calendarFeedApi.getSubscription());
    } catch {
      // A falha aqui não impede gerar um link novo; só não mostramos o estado.
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  /**
   * Issues the token and opens Google Calendar in the same gesture: the plaintext
   * token exists only in this response, so there is nothing to reuse later.
   */
  const handleAddToGoogle = async () => {
    setIsBusy(true);
    setError(null);
    // Opened before the await so the browser still attributes it to the click.
    const googleTab = window.open('', '_blank', 'noopener,noreferrer');
    try {
      const url = await calendarFeedApi.createSubscription();
      setFreshUrl(url);
      const target = subscriptionTargets(url).google;
      if (googleTab) {
        googleTab.location.href = target;
      } else {
        window.location.href = target;
      }
      await loadStatus();
    } catch (err: unknown) {
      googleTab?.close();
      setError(getErrorMessage(err, 'Não foi possível gerar o link de calendário.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleGenerate = async () => {
    setIsBusy(true);
    setError(null);
    try {
      setFreshUrl(await calendarFeedApi.createSubscription());
      await loadStatus();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Não foi possível gerar o link de calendário.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleRevoke = async () => {
    const confirmed = window.confirm(
      'Revogar o link? Os calendários que já o assinaram param de receber seus plantões.'
    );
    if (!confirmed) return;

    setIsBusy(true);
    setError(null);
    try {
      await calendarFeedApi.revokeSubscription();
      setFreshUrl(null);
      await loadStatus();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Não foi possível revogar o link.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!freshUrl) return;
    try {
      await navigator.clipboard.writeText(freshUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Não foi possível copiar. Selecione o link e copie manualmente.');
    }
  };

  const isActive = status?.isActive ?? false;
  const lastUsed = formatDateTime(status?.lastUsedAt);

  return (
    <div className="mb-8 rounded-[2rem] border border-transparent bg-white p-6 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:border-white/5 dark:bg-[#0d1c32] dark:shadow-none md:p-8">
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-[#f7f9fb] shadow-sm dark:bg-[#041329]">
            <CalendarPlus size={22} className="text-[#E9C349]" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-black tracking-tighter text-[#041329] dark:text-white">
              Assinar no seu calendário
            </h2>
            <p className="max-w-xl text-xs font-semibold leading-relaxed text-[#76849f] dark:text-slate-400">
              Leve seus plantões para o Google Agenda em um clique. A assinatura fica
              ativa: novos plantões aparecem sozinhos, na frequência em que o Google
              revalida o calendário — pode levar algumas horas.
            </p>
            {isActive && !freshUrl && (
              <p className="pt-1 text-[11px] font-bold text-[#76849f] dark:text-slate-500">
                Link ativo{lastUsed ? ` · última sincronização em ${lastUsed}` : ''}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-shrink-0 items-center gap-3">
          <button
            onClick={handleAddToGoogle}
            disabled={isBusy}
            className="flex items-center gap-2 rounded-2xl bg-[#E9C349] px-6 py-3.5 text-xs font-black uppercase tracking-widest text-[#041329] transition-all hover:bg-[#facc15] disabled:opacity-40"
          >
            {isBusy ? (
              <Loader size={16} className="animate-spin" />
            ) : (
              <CalendarPlus size={16} />
            )}
            Adicionar ao Google Agenda
          </button>
          <button
            onClick={handleGenerate}
            disabled={isBusy}
            className="rounded-2xl px-4 py-3.5 text-[10px] font-black uppercase tracking-widest text-[#76849f] transition-all hover:text-[#041329] disabled:opacity-40 dark:hover:text-white"
          >
            Outro calendário
          </button>
          {isActive && (
            <button
              onClick={handleRevoke}
              disabled={isBusy}
              aria-label="Revogar link de calendário"
              className="rounded-2xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 p-3.5 text-[#ba1a1a] transition-all hover:bg-[#ba1a1a]/10 disabled:opacity-40"
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-5 flex items-center gap-3 rounded-2xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 px-5 py-4">
          <AlertCircle size={16} className="flex-shrink-0 text-[#ba1a1a]" />
          <span className="text-xs font-bold text-[#041329] dark:text-white">{error}</span>
        </div>
      )}

      {freshUrl && (
        <div className="mt-5 space-y-3 rounded-2xl bg-[#f7f9fb] p-5 dark:bg-[#041329]">
          <p className="text-[10px] font-black uppercase tracking-widest text-[#76849f] dark:text-slate-400">
            Assine agora — este link não será exibido de novo
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['google', 'Google Agenda'],
                ['outlook', 'Outlook'],
                ['webcal', 'Apple / outros'],
              ] as const
            ).map(([key, label]) => (
              <a
                key={key}
                href={subscriptionTargets(freshUrl)[key]}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-[10px] font-black uppercase tracking-widest text-[#041329] shadow-sm transition-all hover:opacity-80 dark:bg-[#0d1c32] dark:text-white"
              >
                <ExternalLink size={14} />
                {label}
              </a>
            ))}
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              readOnly
              value={freshUrl}
              onFocus={(event) => event.target.select()}
              className="flex-1 rounded-xl border border-transparent bg-white px-4 py-3 font-mono text-xs text-[#041329] outline-none dark:border-white/5 dark:bg-[#0d1c32] dark:text-white"
            />
            <button
              onClick={handleCopy}
              className="flex items-center justify-center gap-2 rounded-xl bg-[#041329] px-5 py-3 text-[10px] font-black uppercase tracking-widest text-white transition-all hover:opacity-90 dark:bg-white dark:text-[#041329]"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          <p className="text-[11px] font-semibold leading-relaxed text-[#76849f] dark:text-slate-400">
            Quem tiver este link vê seus plantões sem precisar de senha — não
            compartilhe. Se vazar, gere um novo: o anterior deixa de funcionar.
          </p>
        </div>
      )}
    </div>
  );
}
