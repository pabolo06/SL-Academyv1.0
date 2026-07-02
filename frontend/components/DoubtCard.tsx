'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Doubt } from '@/types';
import { doubtApi } from '@/lib/api';
import { useAuth } from '@/lib/hooks/useAuth';
import { CheckCircle2, Clock, Bot, PenTool, CornerDownRight } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

interface DoubtCardProps {
  doubt: Doubt;
  onUpdate?: () => void;
}

export function DoubtCard({ doubt, onUpdate }: DoubtCardProps) {
  const { user } = useAuth();
  const [isAnswering, setIsAnswering] = useState(false);
  const [answer, setAnswer] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isManager = user?.role === 'manager';
  const isPending = doubt.status === 'pending';

  const handleAnswerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (answer.trim().length < 10) {
      setError('A resposta deve ter pelo menos 10 caracteres');
      return;
    }

    setIsSubmitting(true);

    try {
      await doubtApi.answer(doubt.id, answer);
      setAnswer('');
      setIsAnswering(false);
      if (onUpdate) {
        onUpdate();
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao enviar resposta'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      className="bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 rounded-3xl p-6 md:p-8 space-y-6 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] transition-shadow hover:shadow-[0_20px_40px_-15px_rgba(4,19,41,0.06)] dark:hover:shadow-none dark:hover:border-[#00dce5]/20 group"
    >
      {/* Status Badge & Meta */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <span
          className={`px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border flex items-center gap-2 w-fit ${isPending
              ? 'bg-[#E9C349]/10 text-[#E9C349] border-[#E9C349]/20'
              : 'bg-[#00dce5]/10 text-[#00dce5] border-[#00dce5]/20'
            }`}
        >
          {isPending ? (
            <><Clock size={12} /> Pendente</>
          ) : (
            <><CheckCircle2 size={12} /> Respondida</>
          )}
        </span>
        <span className="text-[10px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">{formatDate(doubt.created_at)}</span>
      </div>

      {/* Doubt Text */}
      <div>
        <p className="text-sm font-medium text-[#041329] dark:text-white whitespace-pre-wrap leading-relaxed">{doubt.text}</p>
      </div>

      {/* Doubt Image */}
      {doubt.image_url && (
        <div className="relative overflow-hidden rounded-2xl border border-[#e2e8f0] dark:border-white/5 aspect-video">
          <Image
            src={doubt.image_url}
            alt="Evidência Visual"
            fill
            sizes="(max-width: 768px) 100vw, 50vw"
            className="object-cover hover:scale-105 transition-transform duration-700"
          />
        </div>
      )}

      {/* AI Summary */}
      {doubt.ai_summary && (
        <div className="p-5 bg-gradient-to-r from-[#ba1a1a]/5 to-transparent dark:from-[#ba1a1a]/10 dark:to-transparent border-l-2 border-[#ba1a1a] rounded-r-2xl border-t border-b border-r border-[#e2e8f0] dark:border-white/5">
          <div className="flex items-center gap-2 mb-2 text-[10px] font-black text-[#ba1a1a] uppercase tracking-widest">
            <Bot size={14} />
            Resumo Analítico IA
          </div>
          <p className="text-xs font-semibold text-[#44474d] dark:text-slate-300 leading-relaxed italic">{doubt.ai_summary}</p>
        </div>
      )}

      {/* Answer Section */}
      {!isPending && doubt.answer && (
        <div className="p-6 bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 rounded-[2rem] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#e2e8f0] dark:border-white/5 pb-4">
            <div className="flex items-center gap-2 text-[11px] font-black text-[#00dce5] uppercase tracking-widest">
              <CornerDownRight size={14} className="text-[#00dce5]" />
              Resposta Tática
            </div>
            {doubt.answered_at && (
              <span className="text-[10px] font-bold text-[#76849f] dark:text-slate-500 uppercase tracking-widest">{formatDate(doubt.answered_at)}</span>
            )}
          </div>
          <p className="text-sm font-medium text-[#041329] dark:text-white whitespace-pre-wrap leading-relaxed">{doubt.answer}</p>

          {(doubt.answered_by_name || doubt.answered_by) && (
            <div className="flex items-center gap-2 pt-2 text-[10px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
              <div className="w-1.5 h-1.5 rounded-full bg-[#00dce5]" />
              Supervisor: <span className="text-[#041329] dark:text-white">{doubt.answered_by_name || 'Gestor'}</span>
            </div>
          )}
        </div>
      )}

      {/* Answer Form (Manager Only) */}
      {isManager && isPending && (
        <div className="pt-6 border-t border-[#e2e8f0] dark:border-white/5">
          <AnimatePresence mode="wait">
            {!isAnswering ? (
              <motion.button
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                onClick={() => setIsAnswering(true)}
                className="w-full px-6 py-4 bg-[#041329] dark:bg-white text-white dark:text-[#041329] rounded-2xl text-[11px] font-black uppercase tracking-widest hover:bg-[#00dce5] hover:text-[#041329] transition-all flex items-center justify-center gap-3 shadow-lg hover:shadow-[0_10px_20px_-10px_rgba(0,220,229,0.5)]"
              >
                <PenTool size={16} />
                Registrar Solução Clínica
              </motion.button>
            ) : (
              <motion.form
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                onSubmit={handleAnswerSubmit}
                className="space-y-4"
              >
                <div className="relative">
                  <textarea
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    rows={4}
                    className="w-full px-5 py-4 bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/10 rounded-2xl text-sm font-medium text-[#041329] dark:text-white placeholder:text-[#76849f] dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#00dce5]/50 transition-all shadow-inner resize-none pb-8"
                    placeholder="Escreva a resposta (mínimo 10 caracteres)..."
                    disabled={isSubmitting}
                  />
                  <span className={`absolute bottom-3 right-4 text-[10px] font-bold ${answer.trim().length >= 10 ? 'text-[#00dce5]' : 'text-[#76849f]'}`}>
                    {answer.trim().length}/10 mín.
                  </span>
                </div>
                {error && (
                  <motion.div
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                    className="flex items-center gap-2 px-4 py-3 bg-[#ba1a1a]/10 border border-[#ba1a1a]/30 rounded-xl text-[10px] font-black text-[#ba1a1a] uppercase tracking-widest"
                  >
                    {error}
                  </motion.div>
                )}
                <div className="flex flex-col sm:flex-row gap-3">
                  <button
                    type="submit"
                    disabled={isSubmitting || answer.trim().length < 10}
                    className={`flex-[2] px-6 py-4 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all ${
                      isSubmitting || answer.trim().length < 10
                        ? 'bg-[#1a2940] text-[#76849f] cursor-not-allowed'
                        : 'bg-[#00dce5] text-[#041329] hover:bg-[#0cc2c9] shadow-[0_10px_20px_-10px_rgba(0,220,229,0.4)]'
                    }`}
                  >
                    {isSubmitting ? 'Postando...' : 'Postar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAnswering(false);
                      setAnswer('');
                      setError(null);
                    }}
                    disabled={isSubmitting}
                    className="flex-1 px-6 py-4 bg-white dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/10 text-[#041329] dark:text-white rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-[#f7f9fb] dark:hover:bg-[#0a192f] transition-all shadow-sm"
                  >
                    Cancelar
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </div>
      )}
    </motion.div>
  );
}
