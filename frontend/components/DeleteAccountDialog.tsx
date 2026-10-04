'use client';

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { ApiError } from '@/lib/api/client';
import { useDeleteAccount } from '@/lib/hooks/useAdminWorkflows';

interface DeleteAccountDialogProps {
  open: boolean;
  onClose: () => void;
}

function deletionErrorMessage(error: unknown): string {
  if (error instanceof ApiError && [409, 500, 503].includes(error.status)) {
    return 'Revogação não confirmada. Tente novamente.';
  }
  return 'Não foi possível excluir a conta. Tente novamente.';
}

export function DeleteAccountDialog({ open, onClose }: DeleteAccountDialogProps) {
  const router = useRouter();
  const { execute, isLoading } = useDeleteAccount();
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canSubmit = confirmation.trim().toUpperCase() === 'EXCLUIR' && !isLoading;

  const handleDelete = async () => {
    if (!canSubmit) return;
    setError(null);
    try {
      const response = await execute();
      if (!response.success) {
        throw new Error('Account deletion was not confirmed');
      }
      router.replace('/login?reason=account_deleted');
    } catch (cause: unknown) {
      setError(deletionErrorMessage(cause));
    }
  };

  const handleClose = () => {
    if (isLoading) return;
    setConfirmation('');
    setError(null);
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto sm:items-center bg-[#041329]/70 p-4 backdrop-blur-sm">
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            className="w-full max-w-[480px] overflow-hidden rounded-2xl border border-red-200 bg-white shadow-2xl dark:border-red-500/20 dark:bg-[#0d1c32]"
          >
            <div className="flex items-start justify-between border-b border-gray-100 p-5 dark:border-white/10 sm:p-6">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/30">
                  <Trash2 size={19} className="text-red-600 dark:text-red-400" />
                </div>
                <div className="min-w-0">
                  <h2 id="delete-account-title" className="text-lg font-black text-[#041329] dark:text-white">
                    Excluir conta
                  </h2>
                  <p className="mt-1 text-sm leading-5 text-[#76849f] dark:text-[#b9c7e4]">
                    Esta ação é permanente e remove seus dados pessoais da plataforma.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={isLoading}
                aria-label="Fechar"
                className="shrink-0 rounded-lg p-1.5 text-[#76849f] transition hover:bg-gray-100 hover:text-[#041329] disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-white/5 dark:hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 p-5 sm:p-6">
              <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle size={18} className="mt-0.5 shrink-0" />
                <p>Você perderá o acesso imediatamente. A exclusão só será concluída após a confirmação do servidor.</p>
              </div>

              <label className="block text-sm font-semibold text-[#041329] dark:text-white" htmlFor="delete-account-confirmation">
                Digite <span className="font-black">EXCLUIR</span> para confirmar
                <input
                  id="delete-account-confirmation"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  disabled={isLoading}
                  autoComplete="off"
                  className="mt-2 w-full rounded-xl border border-gray-200 bg-[#f7f9fb] px-3.5 py-3 text-sm text-[#041329] outline-none transition focus:border-red-400 focus:ring-2 focus:ring-red-100 disabled:opacity-60 dark:border-[#1a3a4f] dark:bg-[#041329] dark:text-white dark:focus:ring-red-500/10"
                />
              </label>

              {error && (
                <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                  {error}
                </p>
              )}

              <div className="flex flex-col gap-2 pt-1 md:flex-row">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={isLoading}
                  className="order-2 inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-gray-200 px-4 py-3 text-sm font-bold text-[#76849f] transition hover:bg-[#f7f9fb] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#1a3a4f] dark:hover:bg-[#041329] md:order-1"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={!canSubmit}
                  className="order-1 inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3 text-sm font-black text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50 md:order-2"
                >
                  {isLoading ? <Loader2 size={17} className="animate-spin" /> : <CheckCircle2 size={17} />}
                  {isLoading ? 'Excluindo...' : 'Excluir conta'}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
