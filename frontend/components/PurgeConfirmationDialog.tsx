'use client';

import { AlertTriangle, Loader2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';

interface PurgeConfirmationDialogProps {
  open: boolean;
  total: number;
  isLoading: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: () => void;
  onRetry?: () => void;
}

export function PurgeConfirmationDialog({
  open,
  total,
  isLoading,
  error,
  onClose,
  onConfirm,
  onRetry,
}: PurgeConfirmationDialogProps) {
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto sm:items-center bg-[#041329]/75 p-4 backdrop-blur-sm">
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="purge-confirm-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            className="w-full max-w-[480px] rounded-2xl border border-red-200 bg-white p-5 shadow-2xl dark:border-red-500/20 dark:bg-[#0d1c32] sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/30">
                  <AlertTriangle size={19} className="text-red-600 dark:text-red-400" />
                </div>
                <div>
                  <h2 id="purge-confirm-title" className="text-lg font-black text-[#041329] dark:text-white">Executar purge</h2>
                  <p className="mt-1 text-sm leading-5 text-[#76849f] dark:text-[#b9c7e4]">Os registros elegíveis serão removidos permanentemente.</p>
                </div>
              </div>
              <button type="button" onClick={onClose} disabled={isLoading} aria-label="Fechar" className="rounded-lg p-1.5 text-[#76849f] hover:bg-gray-100 disabled:opacity-40 dark:hover:bg-white/5">
                <X size={18} />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-2 md:grid-cols-2">
              <div className="rounded-xl bg-red-50 p-4 dark:bg-red-500/10">
                <p className="text-xs font-bold uppercase tracking-wide text-red-700 dark:text-red-300">Registros elegíveis</p>
                <p className="mt-1 text-2xl font-black text-red-700 dark:text-red-200">{total}</p>
              </div>
              <div className="rounded-xl bg-[#f7f9fb] p-4 dark:bg-[#041329]">
                <p className="text-xs font-bold uppercase tracking-wide text-[#76849f]">Confirmação</p>
                <p className="mt-1 text-sm font-bold text-[#041329] dark:text-white">confirm: true</p>
              </div>
            </div>

            {error && (
              <div className="mt-4 space-y-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                <p role="alert">{error}</p>
                {onRetry && <button type="button" onClick={onRetry} className="font-black underline">Tentar novamente</button>}
              </div>
            )}

            <div className="mt-5 flex flex-col gap-2 md:flex-row">
              <button type="button" onClick={onClose} disabled={isLoading} className="order-2 min-h-11 flex-1 rounded-xl border border-gray-200 px-4 py-3 text-sm font-bold text-[#76849f] hover:bg-[#f7f9fb] disabled:opacity-50 dark:border-[#1a3a4f] dark:hover:bg-[#041329] md:order-1">Cancelar</button>
              <button type="button" onClick={onConfirm} disabled={isLoading} className="order-1 inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3 text-sm font-black text-white hover:bg-red-700 disabled:opacity-50 md:order-2">
                {isLoading && <Loader2 size={17} className="animate-spin" />}
                {isLoading ? 'Executando...' : 'Executar purge'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
