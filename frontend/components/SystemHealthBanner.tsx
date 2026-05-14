'use client';

/**
 * S3.4 — SystemHealthBanner
 * Polls /healthz/worker every 60s. Shows a yellow warning banner if Celery workers
 * are offline, so managers can see the problem without checking logs.
 */

import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

const POLL_INTERVAL_MS = 60_000;

export function SystemHealthBanner() {
  const [offline, setOffline] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    // Em dev não há Celery worker local; pular o poll evita 503s no console.
    if (process.env.NODE_ENV !== 'production') return;

    const check = async () => {
      try {
        const res = await fetch('/api/healthz/worker', {
          method: 'GET',
          cache: 'no-store',
          signal: AbortSignal.timeout(4_000),
        });
        setOffline(!res.ok);
      } catch {
        setOffline(true);
      }
    };

    check();
    const timer = setInterval(check, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  if (!offline || dismissed) return null;

  return (
    <div
      role="alert"
      className="flex items-center gap-3 bg-yellow-50 dark:bg-yellow-900/30 border-b border-yellow-300 dark:border-yellow-700 px-4 py-2 text-yellow-800 dark:text-yellow-300 text-sm"
    >
      <AlertTriangle size={16} className="shrink-0" />
      <span className="flex-1">
        <strong>Alerta de sistema:</strong> Workers de processamento (Celery) estão
        inacessíveis. Tarefas automáticas (burnout, embeddings) podem estar paradas.
        Verifique o painel Railway.
      </span>
      <button
        onClick={() => setDismissed(true)}
        aria-label="Fechar alerta"
        className="shrink-0 rounded p-0.5 hover:bg-yellow-200 dark:hover:bg-yellow-800 transition-colors"
      >
        <X size={14} />
      </button>
    </div>
  );
}
