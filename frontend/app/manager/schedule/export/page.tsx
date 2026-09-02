'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, FileSpreadsheet } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { scheduleApi } from '@/lib/api';
import { ApiError } from '@/lib/api/client';

const MONTHS = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
] as const;

const YEAR_WINDOW_SIZE = 11;
const MIN_YEAR = 1;
const MAX_YEAR = 9999;

type Feedback =
  | { type: 'instruction'; message: string }
  | { type: 'success'; message: string }
  | { type: 'error'; message: string };

function getInitialYearWindowStart(currentYear: number): number {
  return Math.max(MIN_YEAR, Math.min(currentYear - 5, MAX_YEAR - YEAR_WINDOW_SIZE + 1));
}

function getYearOptions(start: number): number[] {
  const end = Math.min(start + YEAR_WINDOW_SIZE - 1, MAX_YEAR);
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

function downloadWorkbook(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function getExportErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'EXPORT_ROW_LIMIT_EXCEEDED') return error.message;
    if (error.status === 429) return 'Limite de exportações atingido. Tente novamente mais tarde.';
    if (error.status === 503) return 'Serviço temporariamente indisponível. Tente novamente mais tarde.';
  }

  return 'Não foi possível gerar o arquivo. Tente novamente.';
}

export default function ScheduleExportPage() {
  const currentYear = new Date().getFullYear();
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [yearWindowStart, setYearWindowStart] = useState(() => getInitialYearWindowStart(currentYear));
  const [isGenerating, setIsGenerating] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({
    type: 'instruction',
    message: 'Selecione mês e ano para gerar o arquivo.',
  });

  const yearOptions = useMemo(() => getYearOptions(yearWindowStart), [yearWindowStart]);
  const selectedMonth = Number(month);
  const selectedYear = Number(year);
  const isCompetenceValid = Number.isInteger(selectedMonth)
    && selectedMonth >= 1
    && selectedMonth <= 12
    && Number.isInteger(selectedYear)
    && selectedYear >= MIN_YEAR
    && selectedYear <= MAX_YEAR;

  const handleMonthChange = (value: string) => {
    setMonth(value);
    setFeedback({ type: 'instruction', message: 'Selecione mês e ano para gerar o arquivo.' });
  };

  const handleYearChange = (value: string) => {
    setYear(value);
    setFeedback({ type: 'instruction', message: 'Selecione mês e ano para gerar o arquivo.' });
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isCompetenceValid || isGenerating) {
      setFeedback({ type: 'instruction', message: 'Selecione mês e ano para gerar o arquivo.' });
      return;
    }

    setIsGenerating(true);
    setFeedback({ type: 'instruction', message: 'Gerando arquivo XLSX...' });

    try {
      const result = await scheduleApi.exportBilling({ year: selectedYear, month: selectedMonth });
      if (result.kind === 'no_data') {
        setFeedback({
          type: 'instruction',
          message: 'Não há plantões publicados para a competência selecionada.',
        });
        return;
      }

      if (!(result.blob instanceof Blob) || result.blob.size === 0 || !result.filename) {
        throw new Error('Invalid billing export file');
      }

      downloadWorkbook(result.blob, result.filename);
      setFeedback({ type: 'success', message: 'Arquivo XLSX gerado e download iniciado.' });
    } catch (error: unknown) {
      setFeedback({ type: 'error', message: getExportErrorMessage(error) });
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto w-full max-w-3xl space-y-6 pb-12">
        <div className="space-y-4">
          <Link
            href="/manager/schedule"
            className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-widest text-[#D6E3FF]/55 transition hover:text-[#E9C349]"
          >
            <ArrowLeft size={15} aria-hidden="true" />
            Voltar para escala
          </Link>

          <div className="border-l-2 border-[#E9C349] pl-4">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.28em] text-[#E9C349]">
              <FileSpreadsheet size={15} aria-hidden="true" />
              Faturamento
            </div>
            <h1 className="mt-2 text-3xl font-black uppercase tracking-normal text-white sm:text-4xl">
              Exportar escala para faturamento
            </h1>
          </div>
        </div>

        <section
          aria-labelledby="export-form-title"
          className="border border-white/10 bg-white/[0.03] p-4 sm:p-6"
        >
          <h2 id="export-form-title" className="text-sm font-black uppercase tracking-widest text-white">
            Competência
          </h2>

          <form onSubmit={handleSubmit} className="mt-6 space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block min-w-0 space-y-2">
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-[#D6E3FF]/55">Mês</span>
                <select
                  aria-label="Mês"
                  value={month}
                  onChange={(event) => handleMonthChange(event.target.value)}
                  disabled={isGenerating}
                  className="w-full min-w-0 border border-white/10 bg-[#0d1c32] px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-[#E9C349]/60 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="">Selecione</option>
                  {MONTHS.map((monthName, index) => (
                    <option key={monthName} value={index + 1}>{monthName}</option>
                  ))}
                </select>
              </label>

              <div className="min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="billing-export-year" className="text-[10px] font-black uppercase tracking-[0.2em] text-[#D6E3FF]/55">
                    Ano
                  </label>
                  <div className="flex items-center gap-1" aria-label="Navegação de anos">
                    <button
                      type="button"
                      aria-label="Anos anteriores"
                      onClick={() => setYearWindowStart((value) => Math.max(MIN_YEAR, value - YEAR_WINDOW_SIZE))}
                      disabled={isGenerating || yearWindowStart <= MIN_YEAR}
                      className="flex h-8 w-8 items-center justify-center border border-white/10 text-white transition hover:border-[#E9C349]/60 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronLeft size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Próximos anos"
                      onClick={() => setYearWindowStart((value) => Math.min(MAX_YEAR - YEAR_WINDOW_SIZE + 1, value + YEAR_WINDOW_SIZE))}
                      disabled={isGenerating || yearWindowStart >= MAX_YEAR - YEAR_WINDOW_SIZE + 1}
                      className="flex h-8 w-8 items-center justify-center border border-white/10 text-white transition hover:border-[#E9C349]/60 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <select
                  id="billing-export-year"
                  aria-label="Ano"
                  value={year}
                  onChange={(event) => handleYearChange(event.target.value)}
                  disabled={isGenerating}
                  className="w-full min-w-0 border border-white/10 bg-[#0d1c32] px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-[#E9C349]/60 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="">Selecione</option>
                  {yearOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </div>
            </div>

            <div
              aria-live="polite"
              role={feedback.type === 'error' ? 'alert' : 'status'}
              className={feedback.type === 'error'
                ? 'border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-200'
                : feedback.type === 'success'
                  ? 'border border-[#00dce5]/30 bg-[#00dce5]/10 px-4 py-3 text-sm font-semibold text-[#9ffcff]'
                  : 'border border-white/10 bg-white/[0.02] px-4 py-3 text-sm font-semibold text-[#D6E3FF]/70'}
            >
              {feedback.message}
            </div>

            <button
              type="submit"
              disabled={!isCompetenceValid || isGenerating}
              className="inline-flex w-full items-center justify-center gap-2 bg-[#E9C349] px-5 py-3 text-xs font-black uppercase tracking-widest text-[#041329] transition hover:bg-[#f0d47a] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
            >
              <Download size={16} aria-hidden="true" />
              {isGenerating ? 'Gerando arquivo XLSX...' : 'Gerar arquivo XLSX'}
            </button>
          </form>
        </section>
      </div>
    </DashboardLayout>
  );
}
