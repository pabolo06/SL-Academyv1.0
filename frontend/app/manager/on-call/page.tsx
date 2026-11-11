'use client';

import { useCallback, useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { OnCallImportPanel } from '@/components/manager/OnCallImportPanel';
import { createIdempotencyKey, formatPhone, onCallApi, shiftsApi } from '@/lib/api';
import { HospitalShift, OnCallAssignment, OnCallContact, OnCallSpecialty } from '@/types';
import {
  Plus, Trash2, AlertCircle, CheckCircle2, RefreshCw, Phone, X, CalendarDays,
} from 'lucide-react';

/**
 * Cadastro da equipe de apoio e lançamento da escala de sobreaviso.
 *
 * O gestor recebe a escala pronta do hospital (hoje pediatria, depois outras
 * especialidades e enfermagem) e transcreve aqui. O período é livre porque as
 * escalas chegam como "sexta 07h a segunda 07h", não como turnos.
 */

const ROSTER_DAYS = 30;
const MAX_BULK_ASSIGNMENTS = 250;

function isDateBefore(left: string, right: string): boolean {
  return left < right;
}

/** Expands YYYY-MM-DD values without converting them to browser-local timestamps. */
function getInclusiveDates(start: string, end: string): string[] {
  if (!start || !end || isDateBefore(end, start)) return [];

  const [startYear, startMonth, startDay] = start.split('-').map(Number);
  const [endYear, endMonth, endDay] = end.split('-').map(Number);
  const cursor = new Date(Date.UTC(startYear, startMonth - 1, startDay));
  const last = new Date(Date.UTC(endYear, endMonth - 1, endDay));
  const dates: string[] = [];

  while (cursor <= last) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates;
}

function getBulkErrorMessage(error: unknown): string {
  const apiError = error as {
    message?: unknown;
    retryAfterSeconds?: unknown;
    status?: unknown;
  };
  const message = typeof apiError.message === 'string' ? apiError.message : 'Erro ao lançar turnos';
  if (apiError.status === 429 && Number.isInteger(apiError.retryAfterSeconds)) {
    return `${message} Tente novamente em ${apiError.retryAfterSeconds}s.`;
  }
  return message;
}

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function formatPeriod(assignment: OnCallAssignment, timeZone: string): string {
  const opts: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  };
  return `${new Date(assignment.starts_at).toLocaleString('pt-BR', opts)} → ${new Date(
    assignment.ends_at
  ).toLocaleString('pt-BR', opts)}`;
}

/** Sobreposição é permitida (titular + apoio), mas o gestor precisa enxergar. */
function overlapsAnother(target: OnCallAssignment, all: OnCallAssignment[]): boolean {
  return all.some(
    (other) =>
      other.id !== target.id &&
      other.specialty_id === target.specialty_id &&
      new Date(other.starts_at) < new Date(target.ends_at) &&
      new Date(other.ends_at) > new Date(target.starts_at)
  );
}

export default function ManagerOnCallPage() {
  const [specialties, setSpecialties] = useState<OnCallSpecialty[]>([]);
  const [contacts, setContacts] = useState<OnCallContact[]>([]);
  const [assignments, setAssignments] = useState<OnCallAssignment[]>([]);
  const [shifts, setShifts] = useState<HospitalShift[]>([]);
  const [timeZone, setTimeZone] = useState('America/Sao_Paulo');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [specialtyName, setSpecialtyName] = useState('');
  const [contactForm, setContactForm] = useState({
    specialty_id: '',
    full_name: '',
    phone: '',
    crm: '',
  });
  const [assignmentForm, setAssignmentForm] = useState({
    contact_id: '',
    starts_at: '',
    ends_at: '',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [bulkContactId, setBulkContactId] = useState('');
  const [bulkDates, setBulkDates] = useState<string[]>([]);
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [singleDate, setSingleDate] = useState('');
  const [selectedShiftIds, setSelectedShiftIds] = useState<string[]>([]);
  const [bulkIdempotencyKey, setBulkIdempotencyKey] = useState<string | null>(null);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkConflict, setBulkConflict] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const start = new Date();
      const end = new Date(start.getTime() + ROSTER_DAYS * 24 * 60 * 60 * 1000);
      const [specialtiesData, contactsData, rosterData, shiftsData] = await Promise.all([
        onCallApi.getSpecialties(),
        onCallApi.getContacts(),
        onCallApi.getRoster(start.toISOString(), end.toISOString()),
        shiftsApi.listShifts(),
      ]);
      setSpecialties(specialtiesData.specialties);
      setContacts(contactsData.contacts);
      setAssignments(rosterData.assignments);
      setTimeZone(rosterData.timezone);
      setShifts(
        shiftsData
          .filter((shift) => shift.isActive)
          .sort((left, right) => left.position - right.position)
      );
      setError('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar o sobreaviso');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const flash = (message: string) => {
    setSuccess(message);
    setTimeout(() => setSuccess(''), 3000);
  };

  const run = async (action: () => Promise<unknown>, message: string) => {
    setSubmitting(true);
    setError('');
    try {
      await action();
      flash(message);
      await load();
      return true;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar');
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateSpecialty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!specialtyName.trim()) return;
    const ok = await run(
      () => onCallApi.createSpecialty({ name: specialtyName.trim() }),
      'Especialidade criada'
    );
    if (ok) setSpecialtyName('');
  };

  const handleCreateContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactForm.specialty_id || !contactForm.full_name.trim() || !contactForm.phone.trim()) {
      setError('Especialidade, nome e telefone são obrigatórios');
      return;
    }
    const ok = await run(
      () =>
        onCallApi.createContact({
          specialty_id: contactForm.specialty_id,
          full_name: contactForm.full_name.trim(),
          phone: contactForm.phone.trim(),
          crm: contactForm.crm.trim() || null,
        }),
      'Contato cadastrado'
    );
    if (ok) setContactForm({ specialty_id: '', full_name: '', phone: '', crm: '' });
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignmentForm.contact_id || !assignmentForm.starts_at || !assignmentForm.ends_at) {
      setError('Contato, início e fim são obrigatórios');
      return;
    }
    if (new Date(assignmentForm.ends_at) <= new Date(assignmentForm.starts_at)) {
      setError('O fim do sobreaviso deve ser depois do início');
      return;
    }
    const ok = await run(
      () =>
        onCallApi.createAssignment({
          contact_id: assignmentForm.contact_id,
          starts_at: new Date(assignmentForm.starts_at).toISOString(),
          ends_at: new Date(assignmentForm.ends_at).toISOString(),
          notes: assignmentForm.notes.trim() || null,
        }),
      'Sobreaviso lançado'
    );
    if (ok) setAssignmentForm({ contact_id: '', starts_at: '', ends_at: '', notes: '' });
  };

  const handleDelete = async (kind: 'specialty' | 'contact' | 'assignment', id: string) => {
    const key = `${kind}:${id}`;
    if (deleteConfirm !== key) {
      setDeleteConfirm(key);
      return;
    }
    setDeleteConfirm(null);
    const messages = {
      specialty: 'Especialidade removida com seus contatos e escalas',
      contact: 'Contato removido com suas escalas',
      assignment: 'Sobreaviso removido',
    };
    const actions = {
      specialty: () => onCallApi.deleteSpecialty(id),
      contact: () => onCallApi.deleteContact(id),
      assignment: () => onCallApi.deleteAssignment(id),
    };
    await run(actions[kind], messages[kind]);
  };

  const resetBulkIntent = () => {
    setBulkIdempotencyKey(null);
    setBulkConflict(false);
  };

  const handleAddSingleDate = () => {
    if (!singleDate || bulkDates.includes(singleDate)) return;
    resetBulkIntent();
    setBulkDates((currentDates) => [...currentDates, singleDate].sort());
    setSingleDate('');
  };

  const handleAddDateRange = () => {
    if (!rangeStart || !rangeEnd) return;
    if (isDateBefore(rangeEnd, rangeStart)) {
      setError('A data final não pode ser anterior à data inicial.');
      return;
    }
    const nextDates = getInclusiveDates(rangeStart, rangeEnd);
    const hasNewDate = nextDates.some((date) => !bulkDates.includes(date));
    if (!hasNewDate) return;
    resetBulkIntent();
    setBulkDates((currentDates) => Array.from(new Set([...currentDates, ...nextDates])).sort());
  };

  const handleRemoveBulkDate = (date: string) => {
    resetBulkIntent();
    setBulkDates((currentDates) => currentDates.filter((currentDate) => currentDate !== date));
  };

  const handleToggleShift = (shiftId: string) => {
    resetBulkIntent();
    setSelectedShiftIds((currentIds) =>
      currentIds.includes(shiftId)
        ? currentIds.filter((currentId) => currentId !== shiftId)
        : [...currentIds, shiftId]
    );
  };

  const bulkAssignmentsCount = bulkDates.length * selectedShiftIds.length;
  const isBulkSubmissionBlocked =
    !bulkContactId
    || bulkDates.length === 0
    || selectedShiftIds.length === 0
    || bulkAssignmentsCount > MAX_BULK_ASSIGNMENTS
    || bulkSubmitting
    || bulkConflict;

  const submitBulkAssignments = async (key?: string) => {
    if (isBulkSubmissionBlocked && !key) return;
    const idempotencyKey = key ?? bulkIdempotencyKey ?? createIdempotencyKey();
    setBulkIdempotencyKey(idempotencyKey);
    setBulkSubmitting(true);
    setError('');
    try {
      const response = await onCallApi.createAssignmentsBulk(
        {
          contact_id: bulkContactId,
          dates: bulkDates,
          shift_ids: selectedShiftIds,
        },
        idempotencyKey
      );
      flash(`${response.created_count} atribuição(ões) de sobreaviso criada(s)`);
      setBulkContactId('');
      setBulkDates([]);
      setRangeStart('');
      setRangeEnd('');
      setSingleDate('');
      setSelectedShiftIds([]);
      setBulkIdempotencyKey(null);
      setBulkConflict(false);
      await load();
    } catch (bulkError: unknown) {
      const status = (bulkError as { status?: unknown }).status;
      if (status === 409) {
        setBulkIdempotencyKey(null);
        setBulkConflict(true);
        setError('Não foi possível confirmar o lançamento. Recarregue a escala antes de tentar novamente.');
      } else {
        setError(getBulkErrorMessage(bulkError));
      }
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleBulkSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    await submitBulkAssignments();
  };

  const handleConflictConfirmation = async () => {
    const newKey = createIdempotencyKey();
    setBulkConflict(false);
    setBulkIdempotencyKey(newKey);
    await submitBulkAssignments(newKey);
  };

  const inputClass =
    'w-full bg-white dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 rounded-2xl py-3 px-5 text-sm font-semibold text-[#041329] dark:text-white focus:ring-1 focus:ring-[#00dce5]/40 focus:outline-none transition-all';
  const labelClass =
    'text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-[0.2em] block mb-2';
  const cardClass =
    'bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 border border-transparent dark:border-white/5 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.04)]';

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-5xl mx-auto space-y-8 pb-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <h1 className="text-4xl sm:text-5xl font-black text-[#041329] dark:text-white tracking-tighter">
              Escala de Sobreaviso
            </h1>
            <p className="mt-2 text-sm font-semibold text-[#44474d] dark:text-slate-300 max-w-2xl">
              Cadastre a equipe médica de apoio e lance a escala. Os plantonistas veem quem está de
              sobreaviso e ligam direto pela plataforma.
            </p>
          </div>
          <button
            onClick={load}
            className="flex items-center gap-3 px-6 py-3 bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 rounded-2xl text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest hover:border-[#00dce5]/40 transition-all"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Atualizar
          </button>
        </div>

        {success && (
          <div className="bg-[#00dce5]/10 border-l-2 border-[#00dce5] p-5 rounded-2xl flex items-center gap-4">
            <CheckCircle2 size={18} className="text-[#00dce5]" />
            <span className="text-sm font-black text-[#041329] dark:text-white">{success}</span>
          </div>
        )}
        {error && (
          <div className="bg-[#ba1a1a]/5 border-l-2 border-[#ba1a1a] p-5 rounded-2xl flex items-center gap-4">
            <AlertCircle size={18} className="text-[#ba1a1a]" />
            <span className="text-sm font-black text-[#041329] dark:text-white">{error}</span>
            <button onClick={() => setError('')} className="ml-auto text-[#76849f]">
              <X size={16} />
            </button>
          </div>
        )}

        {/* Especialidades */}
        <section className={cardClass}>
          <h2 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-[0.25em] mb-6">
            Especialidades
          </h2>
          <form onSubmit={handleCreateSpecialty} className="flex flex-col sm:flex-row gap-3 mb-6">
            <input
              value={specialtyName}
              onChange={(e) => setSpecialtyName(e.target.value)}
              placeholder="Ex: Pediatria"
              className={inputClass}
              disabled={submitting}
            />
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center justify-center gap-2 px-8 py-3 bg-[#00dce5] text-[#041329] text-[10px] font-black uppercase tracking-widest rounded-2xl hover:bg-[#3FF5FF] transition-all disabled:opacity-50"
            >
              <Plus size={14} strokeWidth={3} />
              Adicionar
            </button>
          </form>

          {specialties.length === 0 ? (
            <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400">
              Nenhuma especialidade cadastrada. Comece pela pediatria.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {specialties.map((specialty) => (
                <div
                  key={specialty.id}
                  className="flex items-center gap-3 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl pl-5 pr-3 py-2 border border-[#e2e8f0] dark:border-white/5"
                >
                  <span className="text-sm font-black text-[#041329] dark:text-white">
                    {specialty.name}
                  </span>
                  <button
                    onClick={() => handleDelete('specialty', specialty.id)}
                    title="Remove a especialidade com seus contatos e escalas"
                    className={`text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded-lg transition-all ${
                      deleteConfirm === `specialty:${specialty.id}`
                        ? 'bg-[#ba1a1a] text-white'
                        : 'text-[#76849f] hover:text-[#ba1a1a]'
                    }`}
                  >
                    {deleteConfirm === `specialty:${specialty.id}` ? 'Confirmar' : <Trash2 size={12} />}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Contatos */}
        <section className={cardClass}>
          <h2 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-[0.25em] mb-6">
            Contatos de apoio
          </h2>
          <form onSubmit={handleCreateContact} className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
            <div>
              <label className={labelClass}>Especialidade</label>
              <select
                value={contactForm.specialty_id}
                onChange={(e) => setContactForm({ ...contactForm, specialty_id: e.target.value })}
                className={inputClass}
                disabled={submitting || specialties.length === 0}
              >
                <option value="">Selecione</option>
                {specialties.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Nome</label>
              <input
                value={contactForm.full_name}
                onChange={(e) => setContactForm({ ...contactForm, full_name: e.target.value })}
                placeholder="Dra. Ana Pediatra"
                className={inputClass}
                disabled={submitting}
              />
            </div>
            <div>
              <label className={labelClass}>Telefone</label>
              <input
                value={contactForm.phone}
                onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
                placeholder="(11) 99999-8888"
                className={inputClass}
                disabled={submitting}
              />
            </div>
            <div>
              <label className={labelClass}>CRM (opcional)</label>
              <input
                value={contactForm.crm}
                onChange={(e) => setContactForm({ ...contactForm, crm: e.target.value })}
                placeholder="CRM-SP 123456"
                className={inputClass}
                disabled={submitting}
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex items-center justify-center gap-2 px-8 py-3 bg-[#00dce5] text-[#041329] text-[10px] font-black uppercase tracking-widest rounded-2xl hover:bg-[#3FF5FF] transition-all disabled:opacity-50"
              >
                <Plus size={14} strokeWidth={3} />
                Cadastrar contato
              </button>
            </div>
          </form>

          {contacts.length === 0 ? (
            <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400">
              Nenhum contato cadastrado ainda.
            </p>
          ) : (
            <div className="space-y-2">
              {contacts.map((contact) => {
                const specialty = specialties.find((s) => s.id === contact.specialty_id);
                return (
                  <div
                    key={contact.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl px-6 py-4 border border-[#e2e8f0] dark:border-white/5"
                  >
                    <div>
                      <span className="text-[10px] font-black text-[#E9C349] uppercase tracking-widest">
                        {specialty?.name || '—'}
                      </span>
                      <p className="text-base font-black text-[#041329] dark:text-white tracking-tight">
                        {contact.full_name}
                      </p>
                      <p className="flex items-center gap-2 text-sm font-bold text-[#76849f] dark:text-slate-400">
                        <Phone size={12} className="text-[#00dce5]" />
                        {formatPhone(contact.phone)}
                        {contact.crm && ` · ${contact.crm}`}
                      </p>
                    </div>
                    <button
                      onClick={() => handleDelete('contact', contact.id)}
                      className={`text-[9px] font-black uppercase tracking-widest px-4 py-2 rounded-xl transition-all ${
                        deleteConfirm === `contact:${contact.id}`
                          ? 'bg-[#ba1a1a] text-white'
                          : 'text-[#76849f] hover:text-[#ba1a1a]'
                      }`}
                    >
                      {deleteConfirm === `contact:${contact.id}` ? 'Confirmar' : 'Excluir'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Lançamento por turno */}
        <section className={cardClass}>
          <h2 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-[0.25em] mb-2">
            Lançar por turno
          </h2>
          <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400 mb-6">
            Combine um contato, as datas e os turnos configurados pelo hospital. A prévia é local e
            não consulta a escala antes da confirmação.
          </p>

          {shifts.length === 0 ? (
            <p className="rounded-2xl bg-[#f7f9fb] dark:bg-[#041329] px-5 py-4 text-sm font-semibold text-[#76849f] dark:text-slate-400">
              Não há turnos configurados e ativos para lançamento em lote.
            </p>
          ) : (
            <form onSubmit={handleBulkSubmit} className="space-y-6">
              <div>
                <label className={labelClass}>Contato</label>
                <select
                  aria-label="Contato do lançamento por turno"
                  value={bulkContactId}
                  onChange={(event) => {
                    resetBulkIntent();
                    setBulkContactId(event.target.value);
                  }}
                  className={inputClass}
                  disabled={bulkSubmitting || contacts.length === 0}
                >
                  <option value="">Selecione</option>
                  {contacts.map((contact) => {
                    const specialty = specialties.find((item) => item.id === contact.specialty_id);
                    return (
                      <option key={contact.id} value={contact.id}>
                        {specialty?.name ? `${specialty.name} — ` : ''}
                        {contact.full_name}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Adicionar data</label>
                  <div className="flex gap-2">
                    <input
                      type="date"
                      aria-label="Data avulsa"
                      value={singleDate}
                      onChange={(event) => setSingleDate(event.target.value)}
                      className={inputClass}
                      disabled={bulkSubmitting}
                    />
                    <button
                      type="button"
                      onClick={handleAddSingleDate}
                      disabled={!singleDate || bulkSubmitting}
                      className="shrink-0 px-5 py-3 bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest rounded-2xl hover:border-[#00dce5]/40 transition-all disabled:opacity-50"
                    >
                      Adicionar
                    </button>
                  </div>
                </div>
                <div>
                  <label className={labelClass}>Adicionar intervalo inclusivo</label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="date"
                      aria-label="Data inicial do intervalo"
                      value={rangeStart}
                      onChange={(event) => setRangeStart(event.target.value)}
                      className={inputClass}
                      disabled={bulkSubmitting}
                    />
                    <input
                      type="date"
                      aria-label="Data final do intervalo"
                      value={rangeEnd}
                      onChange={(event) => setRangeEnd(event.target.value)}
                      className={inputClass}
                      disabled={bulkSubmitting}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddDateRange}
                    disabled={!rangeStart || !rangeEnd || bulkSubmitting}
                    className="mt-2 px-5 py-3 bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest rounded-2xl hover:border-[#00dce5]/40 transition-all disabled:opacity-50"
                  >
                    Adicionar intervalo
                  </button>
                </div>
              </div>

              <div>
                <span className={labelClass}>Datas selecionadas</span>
                {bulkDates.length === 0 ? (
                  <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400">
                    Adicione pelo menos uma data para montar o lote.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {bulkDates.map((date) => (
                      <span
                        key={date}
                        className="inline-flex items-center gap-2 rounded-xl bg-[#00dce5]/10 px-3 py-2 text-xs font-black text-[#041329] dark:text-white"
                      >
                        {date}
                        <button
                          type="button"
                          aria-label={`Remover ${date}`}
                          onClick={() => handleRemoveBulkDate(date)}
                          disabled={bulkSubmitting}
                          className="text-[#76849f] hover:text-[#ba1a1a] disabled:opacity-50"
                        >
                          <X size={13} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <fieldset>
                <legend className={labelClass}>Turnos</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {shifts.map((shift) => {
                    const isSelected = selectedShiftIds.includes(shift.id);
                    const crossesMidnight = shift.endTime < shift.startTime;
                    return (
                      <label
                        key={shift.id}
                        className={`flex cursor-pointer items-center justify-between gap-4 rounded-2xl border px-5 py-4 transition-all ${
                          isSelected
                            ? 'border-[#00dce5] bg-[#00dce5]/10'
                            : 'border-[#e2e8f0] dark:border-white/5 bg-[#f7f9fb] dark:bg-[#041329]'
                        } ${bulkSubmitting ? 'cursor-not-allowed opacity-50' : ''}`}
                      >
                        <span>
                          <span className="block text-sm font-black text-[#041329] dark:text-white">
                            {shift.label}
                          </span>
                          <span className="text-[11px] font-bold text-[#76849f] dark:text-slate-400">
                            {shift.startTime} – {shift.endTime}
                            {crossesMidnight ? ' (+1 dia)' : ''}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleShift(shift.id)}
                          disabled={bulkSubmitting}
                          className="h-4 w-4 accent-[#00aeb5]"
                        />
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <div className={`rounded-2xl border p-5 ${
                bulkAssignmentsCount > MAX_BULK_ASSIGNMENTS
                  ? 'border-[#ba1a1a]/30 bg-[#ba1a1a]/5'
                  : 'border-[#e2e8f0] dark:border-white/5 bg-[#f7f9fb] dark:bg-[#041329]'
              }`}>
                <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-[0.2em]">
                  Prévia do lançamento
                </p>
                <p className="mt-1 text-2xl font-black text-[#041329] dark:text-white">
                  {bulkAssignmentsCount} atribuição(ões)
                </p>
                <p className="mt-1 text-xs font-bold text-[#76849f] dark:text-slate-400">
                  Máximo por envio: {MAX_BULK_ASSIGNMENTS} atribuições.
                </p>
                {bulkAssignmentsCount > MAX_BULK_ASSIGNMENTS && (
                  <p className="mt-2 text-sm font-bold text-[#ba1a1a]">
                    O lote tem {bulkAssignmentsCount} atribuições e ultrapassa o máximo de {MAX_BULK_ASSIGNMENTS}.
                  </p>
                )}
              </div>

              {bulkConflict && (
                <div className="rounded-2xl border border-[#E9C349]/40 bg-[#E9C349]/10 p-5">
                  <p className="text-sm font-black text-[#041329] dark:text-white">
                    A confirmação do lançamento ficou ambígua. Recarregue a escala para conferir antes de gerar uma nova tentativa.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={load}
                      disabled={loading || bulkSubmitting}
                      className="px-5 py-3 bg-white dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest rounded-2xl disabled:opacity-50"
                    >
                      Recarregar escala
                    </button>
                    <button
                      type="button"
                      onClick={handleConflictConfirmation}
                      disabled={bulkSubmitting}
                      className="px-5 py-3 bg-[#E9C349] text-[#041329] text-[10px] font-black uppercase tracking-widest rounded-2xl disabled:opacity-50"
                    >
                      Conferi, lançar novamente
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={isBulkSubmissionBlocked}
                className="flex items-center justify-center gap-2 px-8 py-3 bg-[#00dce5] text-[#041329] text-[10px] font-black uppercase tracking-widest rounded-2xl hover:bg-[#3FF5FF] transition-all disabled:opacity-50"
              >
                <Plus size={14} strokeWidth={3} />
                {bulkSubmitting ? 'Lançando...' : 'Confirmar lançamento por turno'}
              </button>
            </form>
          )}
        </section>

        <OnCallImportPanel
          onImportSuccess={async (createdCount) => {
            flash(`${createdCount} atribuição(ões) de sobreaviso criada(s)`);
            await load();
          }}
        />

        {/* Escala */}
        <section className={cardClass}>
          <h2 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-[0.25em] mb-2">
            Lançar sobreaviso
          </h2>
          <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400 mb-6">
            Período livre: use 07h de um dia a 07h do outro para o sobreaviso de 24h, ou um bloco
            maior para cobrir o fim de semana inteiro.
          </p>

          <form onSubmit={handleCreateAssignment} className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
            <div className="md:col-span-2">
              <label className={labelClass}>Contato</label>
              <select
                value={assignmentForm.contact_id}
                onChange={(e) => setAssignmentForm({ ...assignmentForm, contact_id: e.target.value })}
                className={inputClass}
                disabled={submitting || contacts.length === 0}
              >
                <option value="">Selecione</option>
                {contacts.map((contact) => {
                  const specialty = specialties.find((s) => s.id === contact.specialty_id);
                  return (
                    <option key={contact.id} value={contact.id}>
                      {specialty?.name ? `${specialty.name} — ` : ''}
                      {contact.full_name}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className={labelClass}>Início</label>
              <input
                type="datetime-local"
                value={assignmentForm.starts_at}
                onChange={(e) =>
                  setAssignmentForm({ ...assignmentForm, starts_at: e.target.value })
                }
                className={inputClass}
                disabled={submitting}
              />
            </div>
            <div>
              <label className={labelClass}>Fim</label>
              <input
                type="datetime-local"
                value={assignmentForm.ends_at}
                min={assignmentForm.starts_at || undefined}
                onChange={(e) => setAssignmentForm({ ...assignmentForm, ends_at: e.target.value })}
                className={inputClass}
                disabled={submitting}
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelClass}>Observação (opcional)</label>
              <input
                value={assignmentForm.notes}
                onChange={(e) => setAssignmentForm({ ...assignmentForm, notes: e.target.value })}
                placeholder="Ex: acionar só após avaliação do plantonista"
                className={inputClass}
                disabled={submitting}
              />
            </div>
            <div className="md:col-span-2 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex items-center justify-center gap-2 px-8 py-3 bg-[#00dce5] text-[#041329] text-[10px] font-black uppercase tracking-widest rounded-2xl hover:bg-[#3FF5FF] transition-all disabled:opacity-50"
              >
                <Plus size={14} strokeWidth={3} />
                Lançar
              </button>
              <button
                type="button"
                onClick={() => {
                  // Atalho para o caso mais comum: sobreaviso de 24h começando
                  // às 07h de hoje.
                  const start = new Date();
                  start.setHours(7, 0, 0, 0);
                  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
                  setAssignmentForm({
                    ...assignmentForm,
                    starts_at: toLocalInputValue(start),
                    ends_at: toLocalInputValue(end),
                  });
                }}
                className="px-6 py-3 bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest rounded-2xl hover:border-[#00dce5]/40 transition-all"
              >
                Preencher 24h (07h→07h)
              </button>
            </div>
          </form>

          <div className="flex items-center gap-3 border-b border-[#f2f4f6] dark:border-white/5 pb-4 mb-4">
            <CalendarDays size={16} className="text-[#00dce5]" />
            <h3 className="text-[11px] font-black text-[#041329] dark:text-white uppercase tracking-[0.2em]">
              Próximos {ROSTER_DAYS} dias
            </h3>
          </div>

          {assignments.length === 0 ? (
            <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400">
              Nenhum sobreaviso lançado para o período.
            </p>
          ) : (
            <div className="space-y-2">
              {assignments.map((assignment) => (
                <div
                  key={assignment.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl px-6 py-4 border border-[#e2e8f0] dark:border-white/5"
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
                    <p className="text-[11px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
                      {formatPeriod(assignment, timeZone)}
                    </p>
                    {overlapsAnother(assignment, assignments) && (
                      <span className="inline-block mt-2 text-[9px] font-black text-[#E9C349] uppercase tracking-widest bg-[#E9C349]/10 px-2 py-1 rounded-lg">
                        Sobrepõe outro sobreaviso desta especialidade
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => handleDelete('assignment', assignment.id)}
                    className={`text-[9px] font-black uppercase tracking-widest px-4 py-2 rounded-xl transition-all ${
                      deleteConfirm === `assignment:${assignment.id}`
                        ? 'bg-[#ba1a1a] text-white'
                        : 'text-[#76849f] hover:text-[#ba1a1a]'
                    }`}
                  >
                    {deleteConfirm === `assignment:${assignment.id}` ? 'Confirmar' : 'Excluir'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
