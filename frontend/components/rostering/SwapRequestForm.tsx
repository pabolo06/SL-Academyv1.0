'use client';
import { useEffect, useState } from 'react';
import { useRostering } from '@/hooks/useRostering';
import { ArrowLeftRight, Loader2 } from 'lucide-react';
import { ShiftType } from '@/types';

interface Slot { slot_id: string; slot_date: string; shift: ShiftType; }
interface Doctor { doctor_id: string; full_name: string; email: string; }

interface SwapRequestFormProps {
  slot: Slot;
  onSuccess: () => void;
  onCancel: () => void;
}

const SHIFT_LABELS: Record<string, string> = {
  morning: 'Manhã', afternoon: 'Tarde', night: 'Noite',
};

export function SwapRequestForm({ slot, onSuccess, onCancel }: SwapRequestFormProps) {
  const { getAvailableDoctors, createSwapRequest, loading } = useRostering();
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [loadingDoctors, setLoadingDoctors] = useState(true);

  useEffect(() => {
    getAvailableDoctors(slot.slot_date, slot.shift).then((data) => {
      if (data) setDoctors(data);
      setLoadingDoctors(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot.slot_date, slot.shift]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('Validando regras de escala...');
    const result = await createSwapRequest(slot.slot_id, targetId, reason || undefined);
    if (result?.swap_request_id) {
      setStatus('success');
      setMessage('Solicitação enviada para aprovação do gestor.');
      setTimeout(onSuccess, 1500);
    } else {
      setStatus('error');
      setMessage('Erro ao registrar solicitação. Verifique os dados e tente novamente.');
    }
  };

  return (
    <div className="rounded-xl border border-gray-200 dark:border-white/10 p-6 space-y-5 max-w-lg">
      <div>
        <h3 className="font-semibold text-lg mb-1">Solicitar Troca de Plantão</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {new Date(slot.slot_date + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })} — {SHIFT_LABELS[slot.shift] ?? slot.shift}
        </p>
      </div>

      {status === 'success' && <div className="p-3 rounded-lg bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 text-sm">{message}</div>}
      {status === 'error' && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 text-sm">{message}</div>}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Médico para troca</label>
          {loadingDoctors ? (
            <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 size={14} className="animate-spin" /> Carregando médicos...</div>
          ) : doctors.length === 0 ? (
            <p className="text-sm text-gray-500">Nenhum médico disponível para este turno.</p>
          ) : (
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              required
              className="w-full rounded-lg border border-gray-300 dark:border-white/10 bg-white dark:bg-white/5 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#E9C349]"
            >
              <option value="">Selecione um médico...</option>
              {doctors.map((d) => (
                <option key={d.doctor_id} value={d.doctor_id}>{d.full_name} ({d.email})</option>
              ))}
            </select>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Motivo (opcional)</label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="Ex: consulta médica, compromisso familiar..."
            className="w-full rounded-lg border border-gray-300 dark:border-white/10 bg-white dark:bg-white/5 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#E9C349] resize-none"
          />
        </div>

        <div className="flex gap-3 pt-1">
          <button type="button" onClick={onCancel} className="flex-1 px-4 py-2 rounded-lg border border-gray-300 dark:border-white/10 text-sm hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!targetId || loading || status === 'success' || loadingDoctors}
            className="flex-1 px-4 py-2 rounded-lg bg-[#E9C349] text-[#041329] font-semibold text-sm hover:bg-[#E9C349]/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
          >
            {loading ? (
              <><Loader2 size={14} className="animate-spin" /> Validando regras...</>
            ) : (
              <><ArrowLeftRight size={14} /> Enviar para Aprovação</>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
