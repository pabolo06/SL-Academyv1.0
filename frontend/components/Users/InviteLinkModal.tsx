'use client';

import { useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Copy, Link2, Loader2, SearchCheck, X } from 'lucide-react';
import type {
  ResendInviteStatus,
  ResendInviteStatusViewModel,
  ResendInviteViewModel,
  User,
} from '@/types';
import { ApiError, userApi } from '@/lib/api';

type InviteLinkModalProps = {
  user: User;
  operationKey: string;
  initialResult?: ResendInviteViewModel;
  initialStatus?: ResendInviteStatus;
  mode?: 'initial' | 'resend';
  onClose: (status: ResendInviteStatus) => void;
  onReleased: () => void;
};

function statusCopy(status: ResendInviteStatus): { title: string; message: string } {
  switch (status) {
    case 'completed':
      return {
        title: 'Convite reenviado',
        message: 'A emissão foi concluída. O link fica disponível somente na resposta original desta operação.',
      };
    case 'processing':
      return {
        title: 'Reenvio em processamento',
        message: 'A emissão já foi iniciada. Consulte o estado manualmente antes de tentar outra ação.',
      };
    case 'ambiguous':
      return {
        title: 'Emissão precisa de reconciliação',
        message: 'A emissão pode ter ocorrido. Um novo reenvio está bloqueado até a consulta desta operação.',
      };
    case 'released':
      return {
        title: 'Reserva liberada',
        message: 'Nenhum link foi emitido. Você pode iniciar um novo reenvio com outra chave.',
      };
    default:
      return { title: 'Status do reenvio', message: '' };
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'resend_reconciliation_required') {
      return 'A emissão precisa ser reconciliada antes de um novo reenvio.';
    }
    if (error.status === 503 || error.status === 408) {
      return 'Não foi possível confirmar o estado da emissão. Consulte novamente de forma manual.';
    }
  }
  return error instanceof Error && error.message
    ? error.message
    : 'Não foi possível consultar o estado do reenvio.';
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }
}

function normalizeStatus(result: ResendInviteStatusViewModel): ResendInviteStatusViewModel {
  return {
    userId: result.userId,
    status: result.status,
    inviteLink: result.status === 'completed' ? result.inviteLink : null,
  };
}

export function InviteLinkModal({
  user,
  operationKey,
  initialResult,
  initialStatus,
  mode = 'resend',
  onClose,
  onReleased,
}: InviteLinkModalProps) {
  const isInitialInvite = mode === 'initial';
  const initialCompleted = initialResult?.status === 'resent';
  const [status, setStatus] = useState<ResendInviteStatus>(
    initialCompleted ? 'completed' : (initialStatus ?? 'processing'),
  );
  const [inviteLink, setInviteLink] = useState<string | null>(initialResult?.inviteLink ?? null);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const copyInviteLink = async () => {
    if (!inviteLink) return;
    const copiedSuccessfully = await copyText(inviteLink);
    setCopied(copiedSuccessfully);
    if (!copiedSuccessfully) setError('Nao foi possivel copiar o link. Selecione e copie o valor manualmente.');
    if (copiedSuccessfully) window.setTimeout(() => setCopied(false), 2000);
  };

  const checkStatus = async () => {
    setChecking(true);
    setError('');
    try {
      const result = normalizeStatus(await userApi.getResendInviteStatus(user.id, operationKey));
      setStatus(result.status);
      if (result.inviteLink) setInviteLink(result.inviteLink);
      if (result.status === 'released') onReleased();
    } catch (statusError: unknown) {
      setError(errorMessage(statusError));
    } finally {
      setChecking(false);
    }
  };

  const copy = statusCopy(status);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto sm:items-center bg-black/60 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-link-modal-title"
        className="bg-white dark:bg-[#0d1c32] rounded-3xl p-8 w-full max-w-md border border-transparent dark:border-[#00dce5]/20 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-6">
          <h3 id="invite-link-modal-title" className="text-xl font-black text-[#041329] dark:text-white">
            {isInitialInvite ? 'Convite Gerado' : status === 'completed' && inviteLink ? 'Convite reenviado' : 'Reenviar convite'}
          </h3>
          <button type="button" onClick={() => onClose(status)} aria-label="Fechar" className="text-[#76849f] hover:text-[#041329] dark:hover:text-white transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className="flex items-center gap-3 mb-5 p-4 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl">
          <div className="w-10 h-10 rounded-full bg-[#00dce5]/20 flex items-center justify-center text-[#00dce5] font-bold text-sm">
            {user.full_name.split(' ').slice(0, 2).map(word => word[0]).join('').toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-[#041329] dark:text-white text-sm truncate">{user.full_name}</p>
            <p className="text-xs text-[#76849f] dark:text-[#b9c7e4] truncate">{user.email ?? 'E-mail não informado'}</p>
          </div>
        </div>

        {status === 'completed' && inviteLink ? (
          <div className="space-y-5">
            <div className="flex items-start gap-3 p-4 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-xl">
              <CheckCircle2 size={18} className="text-emerald-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  {isInitialInvite ? `Convite criado para ${user.email ?? 'o usuário'}` : 'Convite reenviado'}
                </p>
                <p className="text-xs text-emerald-700/80 dark:text-emerald-400 mt-1">
                  {isInitialInvite ? 'O link é válido por 7 dias.' : 'Este link vale por 7 dias.'}
                </p>
              </div>
            </div>
            <div>
              <label htmlFor="resend-invite-link" className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-2">
                <Link2 size={12} className="inline mr-1" /> Link de convite
              </label>
              <div className="flex items-start gap-2">
                <input id="resend-invite-link" type="text" value={inviteLink} readOnly onFocus={event => event.currentTarget.select()} className="flex-1 min-w-0 overflow-x-auto whitespace-nowrap px-3 py-2.5 rounded-xl border border-gray-200 dark:border-[#1a3a4f] bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#00dce5]" />
                <button type="button" onClick={() => void copyInviteLink()} aria-label={copied ? 'Link copiado' : 'Copiar link'} title={copied ? 'Link copiado' : 'Copiar link'} className="flex-shrink-0 px-3 py-2.5 rounded-xl bg-[#00dce5] text-[#041329] hover:bg-[#00c4cc] transition-colors flex items-center gap-2 text-xs font-bold">
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  <span>{copied ? 'Link copiado' : 'Copiar link'}</span>
                </button>
              </div>
              {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className={`flex items-start gap-3 p-4 rounded-xl ${status === 'ambiguous' ? 'bg-amber-50 border border-amber-200 dark:bg-amber-900/20 dark:border-amber-800' : 'bg-blue-50 border border-blue-200 dark:bg-blue-900/20 dark:border-blue-800'}`}>
              {status === 'ambiguous' ? <AlertCircle size={18} className="text-amber-600 flex-shrink-0 mt-0.5" /> : <Loader2 size={18} className="text-blue-600 flex-shrink-0 mt-0.5" />}
              <div>
                <p className="text-sm font-bold text-[#041329] dark:text-white">{copy.title}</p>
                <p className="text-xs text-[#53627a] dark:text-[#b9c7e4] mt-1">{copy.message}</p>
              </div>
            </div>
            {error && <p className="flex items-start gap-2 text-xs text-red-600 dark:text-red-400"><AlertCircle size={14} className="flex-shrink-0 mt-0.5" />{error}</p>}
            {status !== 'released' && (
              <button type="button" onClick={() => void checkStatus()} disabled={checking} className="w-full py-3 rounded-xl border border-[#00dce5] text-[#087b82] dark:text-[#62e8ed] text-sm font-bold hover:bg-[#00dce5]/10 transition-colors disabled:opacity-60 flex items-center justify-center gap-2">
                {checking ? <Loader2 size={16} className="animate-spin" /> : <SearchCheck size={16} />}
                {checking ? 'Consultando...' : 'Consultar status'}
              </button>
            )}
          </div>
        )}

        <button type="button" onClick={() => onClose(status)} className="w-full mt-6 py-3 rounded-xl border border-gray-200 dark:border-[#1a3a4f] text-sm font-semibold text-[#76849f] hover:bg-[#f7f9fb] dark:hover:bg-[#041329] transition-colors">
          {isInitialInvite ? 'Concluir' : 'Fechar'}
        </button>
      </div>
    </div>
  );
}
