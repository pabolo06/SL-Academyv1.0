'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { DashboardLayout } from '@/components/DashboardLayout';
import { trackApi, trackAttachmentApi, trackModuleApi, lessonApi, questionApi } from '@/lib/api';
import { Track, TrackAttachment, TrackModule, Lesson, QuestionAdmin, QuestionType } from '@/types';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
    Plus, Edit3, Trash2, Play, RefreshCw, Settings, ChevronLeft,
    CheckCircle2, AlertCircle, Clock, X, Film, Link, HelpCircle, Save,
    FileText, Upload, Download,
} from 'lucide-react';

function SkeletonLesson() {
    return (
        <div className="bg-[#0D1C32] border border-white/5 p-8 animate-pulse">
            <div className="flex items-start gap-6 mb-8">
                <div className="w-12 h-12 bg-white/5 flex-shrink-0" />
                <div className="flex-1 space-y-3">
                    <div className="h-4 bg-white/5 w-2/3" />
                    <div className="h-3 bg-white/5 w-1/2" />
                </div>
            </div>
            <div className="grid grid-cols-2 gap-0.5">
                <div className="h-10 bg-white/5" />
                <div className="h-10 bg-white/5" />
            </div>
        </div>
    );
}

export default function LessonManagementClient() {
    const params = useParams();
    const router = useRouter();
    const trackId = params.trackId as string;

    const [track, setTrack] = useState<Track | null>(null);
    const [lessons, setLessons] = useState<Lesson[]>([]);
    const [modules, setModules] = useState<TrackModule[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [showForm, setShowForm] = useState(false);
    const [editingLesson, setEditingLesson] = useState<Lesson | null>(null);
    const [formData, setFormData] = useState({
        title: '',
        description: '',
        module_id: '',
        video_url: '',
        duration_seconds: 0,
        position: 0,
    });

    // Módulos (agrupamento de aulas dentro da trilha)
    const [showModuleForm, setShowModuleForm] = useState(false);
    const [editingModule, setEditingModule] = useState<TrackModule | null>(null);
    const [moduleFormData, setModuleFormData] = useState({ title: '', description: '' });
    const [moduleSubmitting, setModuleSubmitting] = useState(false);
    const [moduleFormError, setModuleFormError] = useState<string | null>(null);
    const [moduleDeleteConfirm, setModuleDeleteConfirm] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
    const [successMsg, setSuccessMsg] = useState<string | null>(null);
    const [formError, setFormError] = useState<string | null>(null);

    // PDF attachments (support documents)
    const [attachments, setAttachments] = useState<TrackAttachment[]>([]);
    const [uploadingPdf, setUploadingPdf] = useState(false);
    const [attachmentError, setAttachmentError] = useState<string | null>(null);
    const [attachmentDeleteConfirm, setAttachmentDeleteConfirm] = useState<string | null>(null);

    // Questions (test management) — supports persisted (edit mode) + drafts (create mode)
    type DraftQuestion = {
        draftId: string;
        type: QuestionType;
        question_text: string;
        options: string[];
        correct_option_index: number;
    };
    const [questions, setQuestions] = useState<QuestionAdmin[]>([]);
    const [pendingQuestions, setPendingQuestions] = useState<DraftQuestion[]>([]);
    const [questionsLoading, setQuestionsLoading] = useState(false);
    const [questionDraft, setQuestionDraft] = useState<{
        type: QuestionType;
        question_text: string;
        options: string[];
        correct_option_index: number;
    }>({ type: 'post', question_text: '', options: ['', ''], correct_option_index: 0 });
    const [questionError, setQuestionError] = useState<string | null>(null);
    const [questionSubmitting, setQuestionSubmitting] = useState(false);
    const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
    const [editingDraftId, setEditingDraftId] = useState<string | null>(null);


    useEffect(() => {
        if (!trackId) return;
        if (isSupabaseConfigured()) {
            supabase.auth.getSession().then(() => fetchTrackAndLessons());
        } else {
            fetchTrackAndLessons();
        }
    }, [trackId]);

    useEffect(() => {
        if (showForm) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = '';
        }
        return () => { document.body.style.overflow = ''; };
    }, [showForm]);

    const fetchTrackAndLessons = async (retryCount = 0) => {
        setIsLoading(true);
        setError(null);
        try {
            const [trackData, lessonsData, modulesData, attachmentsData] = await Promise.all([
                trackApi.getById(trackId),
                lessonApi.getByTrack(trackId),
                trackModuleApi.getByTrack(trackId),
                trackAttachmentApi.getByTrack(trackId).catch(() => []),
            ]);
            setTrack(trackData);
            setLessons(lessonsData.filter(l => !l.deleted_at).sort((a, b) => a.position - b.position));
            setModules(modulesData.filter(m => !m.deleted_at).sort((a, b) => a.position - b.position));
            setAttachments(attachmentsData);
            setIsLoading(false);
        } catch (err: any) {
            if (retryCount === 0 && err.message === 'Failed to fetch') {
                setTimeout(() => fetchTrackAndLessons(1), 2000);
            } else {
                setError(err.message || 'Erro ao carregar dados');
                setIsLoading(false);
            }
        }
    };

    // Posição é única por módulo, não por trilha: a posição 1 existe em cada
    // módulo e também no grupo "Geral".
    const lessonsOfModule = (moduleId: string) =>
        lessons.filter(l => (l.module_id || '') === moduleId);

    const nextPositionInModule = (moduleId: string) => {
        const group = lessonsOfModule(moduleId);
        return group.length > 0 ? Math.max(...group.map(l => l.position)) + 1 : 1;
    };

    const handleCreate = (moduleId = '') => {
        setEditingLesson(null);
        setFormData({
            title: '',
            description: '',
            module_id: moduleId,
            video_url: '',
            duration_seconds: 0,
            position: nextPositionInModule(moduleId),
        });
        setFormError(null);
        setShowForm(true);
    };

    // Trocar o módulo no formulário move a aula para o fim do módulo destino:
    // manter a posição antiga colidiria com uma aula que já está lá.
    const handleFormModuleChange = (moduleId: string) => {
        setFormData(prev => ({
            ...prev,
            module_id: moduleId,
            position: editingLesson && (editingLesson.module_id || '') === moduleId
                ? editingLesson.position
                : nextPositionInModule(moduleId),
        }));
    };

    const handleEdit = (lesson: Lesson) => {
        setEditingLesson(lesson);
        setFormData({
            title: lesson.title,
            description: lesson.description || '',
            module_id: lesson.module_id || '',
            video_url: lesson.video_url,
            duration_seconds: lesson.duration_seconds,
            position: lesson.position,
        });
        setFormError(null);
        setShowForm(true);
        loadQuestions(lesson.id);
    };

    const handleCreateModule = () => {
        setEditingModule(null);
        setModuleFormData({ title: '', description: '' });
        setModuleFormError(null);
        setShowModuleForm(true);
    };

    const handleEditModule = (module: TrackModule) => {
        setEditingModule(module);
        setModuleFormData({ title: module.title, description: module.description || '' });
        setModuleFormError(null);
        setShowModuleForm(true);
    };

    const handleSubmitModule = async (e: React.FormEvent) => {
        e.preventDefault();
        const title = moduleFormData.title.trim();
        if (!title) { setModuleFormError('Nome do módulo é obrigatório'); return; }

        setModuleSubmitting(true);
        setModuleFormError(null);
        try {
            const payload = {
                title,
                description: moduleFormData.description.trim() || undefined,
            };
            if (editingModule) {
                await trackModuleApi.update(trackId, editingModule.id, payload);
                setSuccessMsg('MÓDULO ATUALIZADO');
            } else {
                const nextPosition = modules.length > 0
                    ? Math.max(...modules.map(m => m.position)) + 1
                    : 0;
                await trackModuleApi.create(trackId, { ...payload, position: nextPosition });
                setSuccessMsg('MÓDULO REGISTRADO');
            }
            setShowModuleForm(false);
            setEditingModule(null);
            fetchTrackAndLessons();
            setTimeout(() => setSuccessMsg(null), 3000);
        } catch (err: any) {
            setModuleFormError(err.message || 'Erro ao salvar módulo');
        } finally {
            setModuleSubmitting(false);
        }
    };

    const handleDeleteModule = async (moduleId: string) => {
        if (moduleDeleteConfirm !== moduleId) { setModuleDeleteConfirm(moduleId); return; }
        try {
            await trackModuleApi.delete(trackId, moduleId);
            setModuleDeleteConfirm(null);
            setSuccessMsg('MÓDULO REMOVIDO — AULAS MOVIDAS PARA GERAL');
            fetchTrackAndLessons();
            setTimeout(() => setSuccessMsg(null), 3000);
        } catch (err: any) {
            setError(err.message || 'Erro ao excluir módulo');
        }
    };

    const loadQuestions = async (lessonId: string) => {
        setQuestionsLoading(true);
        try {
            const data = await questionApi.getByLessonAdmin(lessonId);
            setQuestions(data);
        } catch {
            setQuestions([]);
        } finally {
            setQuestionsLoading(false);
        }
    };

    const resetQuestionDraft = () => {
        setQuestionDraft({ type: 'post', question_text: '', options: ['', ''], correct_option_index: 0 });
        setEditingQuestionId(null);
        setEditingDraftId(null);
        setQuestionError(null);
    };

    const handleSubmitQuestion = async () => {
        const text = questionDraft.question_text.trim();
        const opts = questionDraft.options.map(o => o.trim()).filter(o => o.length > 0);
        if (!text) { setQuestionError('Texto da pergunta obrigatório'); return; }
        if (opts.length < 2) { setQuestionError('Mínimo de 2 alternativas'); return; }
        if (questionDraft.correct_option_index >= opts.length) {
            setQuestionError('Alternativa correta inválida'); return;
        }
        setQuestionError(null);

        // CREATE-MODE drafts: keep in local state, persist on lesson save
        if (!editingLesson) {
            if (editingDraftId) {
                setPendingQuestions(prev => prev.map(p => p.draftId === editingDraftId ? {
                    ...p, type: questionDraft.type, question_text: text, options: opts, correct_option_index: questionDraft.correct_option_index,
                } : p));
            } else {
                setPendingQuestions(prev => [...prev, {
                    draftId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                    type: questionDraft.type,
                    question_text: text,
                    options: opts,
                    correct_option_index: questionDraft.correct_option_index,
                }]);
            }
            resetQuestionDraft();
            return;
        }

        // EDIT-MODE: persist immediately
        setQuestionSubmitting(true);
        try {
            if (editingQuestionId) {
                await questionApi.update(editingQuestionId, {
                    type: questionDraft.type,
                    question_text: text,
                    options: opts,
                    correct_option_index: questionDraft.correct_option_index,
                });
            } else {
                await questionApi.create({
                    lesson_id: editingLesson.id,
                    type: questionDraft.type,
                    question_text: text,
                    options: opts,
                    correct_option_index: questionDraft.correct_option_index,
                });
            }
            resetQuestionDraft();
            await loadQuestions(editingLesson.id);
        } catch (err: any) {
            setQuestionError(err.message || 'Erro ao salvar pergunta');
        } finally {
            setQuestionSubmitting(false);
        }
    };

    const handleEditQuestion = (q: QuestionAdmin) => {
        setEditingQuestionId(q.id);
        setEditingDraftId(null);
        setQuestionDraft({
            type: q.type,
            question_text: q.question_text,
            options: q.options.length >= 2 ? [...q.options] : [...q.options, ''],
            correct_option_index: q.correct_option_index,
        });
        setQuestionError(null);
    };

    const handleEditDraft = (d: DraftQuestion) => {
        setEditingDraftId(d.draftId);
        setEditingQuestionId(null);
        setQuestionDraft({
            type: d.type,
            question_text: d.question_text,
            options: d.options.length >= 2 ? [...d.options] : [...d.options, ''],
            correct_option_index: d.correct_option_index,
        });
        setQuestionError(null);
    };

    const handleDeleteDraft = (draftId: string) => {
        setPendingQuestions(prev => prev.filter(p => p.draftId !== draftId));
        if (editingDraftId === draftId) resetQuestionDraft();
    };

    const handleDeleteQuestion = async (id: string) => {
        if (!editingLesson) return;
        try {
            await questionApi.delete(id);
            await loadQuestions(editingLesson.id);
            if (editingQuestionId === id) resetQuestionDraft();
        } catch (err: any) {
            setQuestionError(err.message || 'Erro ao excluir');
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.title.trim()) { setFormError('Título é obrigatório'); return; }
        if (!formData.video_url.trim()) { setFormError('Link do vídeo é obrigatório'); return; }
        if (formData.duration_seconds <= 0) { setFormError('Duração deve ser maior que zero'); return; }
        const duplicate = lessons.find(l =>
            l.position === formData.position
            && (l.module_id || '') === formData.module_id
            && l.id !== editingLesson?.id
        );
        if (duplicate) { setFormError(`Já existe uma aula na posição ${formData.position} neste módulo`); return; }

        setIsSubmitting(true);
        setFormError(null);
        try {
            const videoUrl = formData.video_url.trim();
            const lessonData = {
                track_id: String(trackId),
                module_id: formData.module_id || null,
                title: formData.title.trim(),
                description: formData.description?.trim() || '',
                video_url: videoUrl.trim(),
                duration_seconds: Number(formData.duration_seconds),
                position: Number(formData.position),
            };
            if (editingLesson) {
                await lessonApi.update(editingLesson.id, lessonData);
                setSuccessMsg('AULA ATUALIZADA NO CORE');
                setShowForm(false);
                setFormData({ title: '', description: '', module_id: '', video_url: '', duration_seconds: 0, position: 0 });
                setEditingLesson(null);
                setQuestions([]);
                resetQuestionDraft();
            } else {
                // Create — persist any pending draft questions, then switch to edit mode
                const created = await lessonApi.create(lessonData);
                if (pendingQuestions.length > 0) {
                    await Promise.all(pendingQuestions.map(p =>
                        questionApi.create({
                            lesson_id: created.id,
                            type: p.type,
                            question_text: p.question_text,
                            options: p.options,
                            correct_option_index: p.correct_option_index,
                        }).catch(() => null)
                    ));
                    setPendingQuestions([]);
                }
                setSuccessMsg(pendingQuestions.length > 0
                    ? `AULA REGISTRADA COM ${pendingQuestions.length} ${pendingQuestions.length === 1 ? 'AVALIAÇÃO' : 'AVALIAÇÕES'}`
                    : 'AULA REGISTRADA — ADICIONE AS AVALIAÇÕES'
                );
                setEditingLesson(created);
                loadQuestions(created.id);
            }
            fetchTrackAndLessons();
            setTimeout(() => setSuccessMsg(null), 3000);
        } catch (err: any) {
            setFormError(err.message || 'Erro ao salvar aula');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (lessonId: string) => {
        if (deleteConfirm !== lessonId) { setDeleteConfirm(lessonId); return; }
        try {
            await lessonApi.delete(lessonId);
            setDeleteConfirm(null);
            setSuccessMsg('AULA REMOVIDA DO REGISTRO');
            fetchTrackAndLessons();
            setTimeout(() => setSuccessMsg(null), 3000);
        } catch (err: any) {
            setError(err.message || 'Erro ao excluir aula');
        }
    };

    const handleCancel = () => {
        setShowForm(false);
        setFormData({ title: '', description: '', module_id: '', video_url: '', duration_seconds: 0, position: 0 });
        setEditingLesson(null);
        setFormError(null);
        setQuestions([]);
        setPendingQuestions([]);
        resetQuestionDraft();
    };

    const formatDuration = (seconds: number) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m}:${s.toString().padStart(2, '0')}`;
    };

    const formatFileSize = (bytes: number) => {
        if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    };

    const reloadAttachments = async () => {
        try {
            setAttachments(await trackAttachmentApi.getByTrack(trackId));
        } catch {
            // mantém a lista atual; erro de listagem não deve derrubar a página
        }
    };

    const handlePdfSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.type !== 'application/pdf') {
            setAttachmentError('Apenas arquivos PDF são aceitos');
            return;
        }
        setUploadingPdf(true);
        setAttachmentError(null);
        try {
            await trackAttachmentApi.upload(trackId, file);
            await reloadAttachments();
            setSuccessMsg('DOCUMENTO ANEXADO À TRILHA');
            setTimeout(() => setSuccessMsg(null), 3000);
        } catch (err: any) {
            setAttachmentError(err.message || 'Erro ao anexar documento');
        } finally {
            setUploadingPdf(false);
        }
    };

    const handleDeleteAttachment = async (attachmentId: string) => {
        if (attachmentDeleteConfirm !== attachmentId) {
            setAttachmentDeleteConfirm(attachmentId);
            return;
        }
        setAttachmentDeleteConfirm(null);
        setAttachmentError(null);
        try {
            await trackAttachmentApi.delete(trackId, attachmentId);
            await reloadAttachments();
            setSuccessMsg('DOCUMENTO REMOVIDO DA TRILHA');
            setTimeout(() => setSuccessMsg(null), 3000);
        } catch (err: any) {
            setAttachmentError(err.message || 'Erro ao remover documento');
        }
    };

    const handleOpenAttachment = async (attachmentId: string) => {
        setAttachmentError(null);
        try {
            const { url } = await trackAttachmentApi.getDownloadUrl(trackId, attachmentId);
            window.open(url, '_blank', 'noopener,noreferrer');
        } catch (err: any) {
            setAttachmentError(err.message || 'Erro ao abrir documento');
        }
    };

    const durationMinutes = Math.floor((formData.duration_seconds || 0) / 60);
    const durationSeconds = (formData.duration_seconds || 0) % 60;

    // "Geral" só aparece quando tem aula solta; módulos aparecem sempre, mesmo
    // vazios, senão o gestor cria um módulo e não vê onde pendurar as aulas.
    const lessonGroups: { module: TrackModule | null; lessons: Lesson[] }[] = [
        { module: null, lessons: lessonsOfModule('') },
        ...modules.map(module => ({ module, lessons: lessonsOfModule(module.id) })),
    ].filter(group => group.module !== null || group.lessons.length > 0);

    const renderLessonCard = (lesson: Lesson) => (
        <div key={lesson.id} className="group bg-[#0D1C32] border border-white/5 p-8 flex flex-col hover:bg-[#1C2A41] transition-all">
            <div className="flex items-start justify-between mb-8">
                <div className="flex items-center gap-6">
                    <div className="w-12 h-12 bg-[#041329] border border-white/10 flex items-center justify-center text-[#E9C349] font-black text-lg group-hover:scale-110 transition-transform duration-500">
                        {lesson.position}
                    </div>
                    <div>
                        <h3 className="text-base font-black text-white uppercase tracking-tighter leading-tight group-hover:text-[#E9C349] transition-colors">
                            {lesson.title}
                        </h3>
                        <div className="flex items-center gap-2 mt-1">
                            <Play size={8} className="text-[#C41E3A]" />
                            <span className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-widest">
                                Ref: OSL-MOD-{lesson.id.toString().slice(-4)}
                            </span>
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-1 px-3 py-2 bg-[#041329] border border-white/10 text-[9px] font-black text-white uppercase tracking-widest flex-shrink-0">
                    <Clock size={9} className="text-[#E9C349]" />
                    {formatDuration(lesson.duration_seconds)}
                </div>
            </div>

            {lesson.description && (
                <p className="text-[10px] font-bold text-[#D6E3FF]/30 uppercase tracking-widest leading-relaxed line-clamp-2 mb-10">
                    {lesson.description}
                </p>
            )}

            <div className="grid grid-cols-2 gap-0.5 mt-auto">
                <button
                    onClick={() => handleEdit(lesson)}
                    className="flex items-center justify-center gap-3 py-4 bg-[#0A192F] text-[9px] font-black text-white uppercase tracking-widest hover:bg-[#15233D] border border-white/5 transition-all"
                >
                    Editar
                    <Edit3 size={12} className="text-[#00F5FF]" />
                </button>
                <button
                    onClick={() => handleDelete(lesson.id)}
                    className={`flex items-center justify-center gap-3 py-4 text-[9px] font-black uppercase tracking-widest border border-white/5 transition-all ${
                        deleteConfirm === lesson.id
                            ? 'bg-[#C41E3A] text-white hover:bg-[#E62E4D]'
                            : 'bg-[#0A192F] text-[#D6E3FF]/30 hover:text-[#C41E3A] hover:bg-[#15233D]'
                    }`}
                >
                    {deleteConfirm === lesson.id ? 'Confirmar' : 'Excluir'}
                    <Trash2 size={12} className={deleteConfirm === lesson.id ? 'text-white' : 'text-[#C41E3A]/40'} />
                </button>
            </div>
        </div>
    );

    return (
        <DashboardLayout requiredRole="manager">
            <div className="max-w-7xl mx-auto space-y-10">

                {/* Header */}
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-8 py-2">
                    <div>
                        <div className="flex items-center gap-3 mb-4">
                            <button
                                onClick={() => router.push('/manager/tracks')}
                                className="flex items-center gap-2 text-[#D6E3FF]/30 hover:text-white transition-colors"
                            >
                                <ChevronLeft size={14} strokeWidth={3} />
                            </button>
                            <div className="w-1.5 h-6 bg-[#E9C349]" />
                            <span className="text-[10px] font-black text-white uppercase tracking-[0.4em]">
                                Administrative Portal : Lesson Logistics
                            </span>
                        </div>
                        <h1 className="text-4xl sm:text-5xl font-black text-white tracking-tighter uppercase mb-2">
                            {track?.title || 'Gerenciar'} <span className="text-[#E9C349]">Aulas</span>
                        </h1>
                        <p className="text-[#D6E3FF]/40 text-sm font-bold uppercase tracking-widest leading-relaxed max-w-2xl">
                            Conteúdo educacional desta trilha clínica. Agrupe as aulas em módulos e defina a sequência de exibição.
                        </p>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-1">
                        <button
                            onClick={handleCreateModule}
                            className="flex items-center justify-center gap-3 px-8 py-4 bg-[#0A192F] border border-white/10 text-white text-[10px] font-black uppercase tracking-widest hover:bg-[#15233D] transition-all"
                        >
                            <Plus size={14} strokeWidth={3} />
                            Novo Módulo
                        </button>
                        <button
                            onClick={() => handleCreate()}
                            className="flex items-center justify-center gap-3 px-8 py-4 bg-[#E9C349] text-[#041329] text-[10px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all transform hover:-translate-y-0.5 active:translate-y-0"
                        >
                            <Plus size={14} strokeWidth={3} />
                            Registrar Aula
                        </button>
                    </div>
                </div>

                {/* Status Feedback */}
                {(successMsg || error) && (
                    <div className="grid grid-cols-1 gap-1">
                        {successMsg && (
                            <div className="bg-[#00F5FF]/10 border-l-2 border-[#00F5FF] p-6 flex items-center gap-4">
                                <CheckCircle2 size={18} className="text-[#00F5FF]" />
                                <span className="text-[10px] font-black text-white uppercase tracking-widest">{successMsg}</span>
                            </div>
                        )}
                        {error && (
                            <div className="bg-[#C41E3A]/10 border-l-2 border-[#C41E3A] p-6 flex items-center justify-between gap-4">
                                <div className="flex items-center gap-4">
                                    <AlertCircle size={18} className="text-[#C41E3A]" />
                                    <span className="text-[10px] font-black text-white uppercase tracking-widest">{error}</span>
                                </div>
                                <button
                                    onClick={() => fetchTrackAndLessons()}
                                    className="text-[9px] font-black text-[#C41E3A] uppercase tracking-widest hover:text-white transition-colors"
                                >
                                    Reiniciar
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {/* Lesson Grid */}
                {isLoading ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
                        {[1, 2, 3, 4].map(i => <SkeletonLesson key={i} />)}
                    </div>
                ) : lessonGroups.length === 0 ? (
                    <div className="bg-[#0D1C32] border border-white/5 p-24 text-center">
                        <div className="w-16 h-16 bg-[#041329] border border-white/10 flex items-center justify-center mx-auto mb-6">
                            <Film size={30} className="text-[#E9C349]/20" />
                        </div>
                        <h3 className="text-xs font-black text-white uppercase tracking-[0.4em] mb-4">Lesson Registry Empty</h3>
                        <p className="text-[10px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest mb-10">
                            Nenhuma aula registrada nesta trilha.
                        </p>
                        <button
                            onClick={() => handleCreate()}
                            className="px-10 py-3 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all"
                        >
                            Iniciar Registro Pioneiro
                        </button>
                    </div>
                ) : (
                    <div className="space-y-10">
                        {lessonGroups.map(({ module, lessons: groupLessons }) => (
                            <div key={module?.id || 'ungrouped'} className="space-y-1">
                                <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-2">
                                    <div>
                                        <div className="flex items-center gap-3">
                                            <div className="w-1.5 h-5 bg-[#E9C349]" />
                                            <span className="text-[11px] font-black text-white uppercase tracking-[0.35em]">
                                                {module ? module.title : 'Geral'}
                                            </span>
                                            <span className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-widest">
                                                {groupLessons.length} {groupLessons.length === 1 ? 'aula' : 'aulas'}
                                            </span>
                                        </div>
                                        {module?.description && (
                                            <p className="text-[10px] font-bold text-[#D6E3FF]/30 uppercase tracking-widest mt-2 ml-5">
                                                {module.description}
                                            </p>
                                        )}
                                    </div>

                                    <div className="flex items-center gap-1">
                                        <button
                                            onClick={() => handleCreate(module?.id || '')}
                                            className="px-5 py-2 bg-[#0A192F] border border-white/5 text-[9px] font-black text-white uppercase tracking-widest hover:bg-[#15233D] transition-all"
                                        >
                                            + Aula
                                        </button>
                                        {module && (
                                            <>
                                                <button
                                                    onClick={() => handleEditModule(module)}
                                                    className="px-5 py-2 bg-[#0A192F] border border-white/5 text-[9px] font-black text-[#D6E3FF]/50 uppercase tracking-widest hover:text-white hover:bg-[#15233D] transition-all"
                                                >
                                                    Renomear
                                                </button>
                                                <button
                                                    onClick={() => handleDeleteModule(module.id)}
                                                    className={`px-5 py-2 border border-white/5 text-[9px] font-black uppercase tracking-widest transition-all ${
                                                        moduleDeleteConfirm === module.id
                                                            ? 'bg-[#C41E3A] text-white hover:bg-[#E62E4D]'
                                                            : 'bg-[#0A192F] text-[#D6E3FF]/30 hover:text-[#C41E3A] hover:bg-[#15233D]'
                                                    }`}
                                                    title="As aulas do módulo voltam para o grupo Geral"
                                                >
                                                    {moduleDeleteConfirm === module.id ? 'Confirmar' : 'Excluir módulo'}
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </div>

                                {groupLessons.length === 0 ? (
                                    <div className="bg-[#0D1C32] border border-dashed border-white/10 p-10 text-center">
                                        <p className="text-[10px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest">
                                            Módulo sem aulas. Use “+ Aula” para adicionar a primeira.
                                        </p>
                                    </div>
                                ) : (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
                                        {groupLessons.map(renderLessonCard)}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                )}

                {lessons.length > 0 && (
                    <p className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-[0.3em] text-center pb-4">
                        {lessons.length} {lessons.length === 1 ? 'aula' : 'aulas'} no registro desta trilha
                    </p>
                )}

                {/* PDF Attachments */}
                {!isLoading && (
                    <div className="space-y-6">
                        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
                            <div>
                                <div className="flex items-center gap-3 mb-3">
                                    <div className="w-1.5 h-5 bg-[#E9C349]" />
                                    <span className="text-[10px] font-black text-white uppercase tracking-[0.4em]">
                                        Documentos de Apoio
                                    </span>
                                </div>
                                <p className="text-[10px] font-bold text-[#D6E3FF]/40 uppercase tracking-widest">
                                    PDFs anexados a esta trilha, visíveis para os médicos. Máximo de 20 MB por arquivo.
                                </p>
                            </div>

                            <label
                                className={`flex items-center justify-center gap-3 px-8 py-4 bg-[#00F5FF] text-[#041329] text-[10px] font-black uppercase tracking-widest transition-all cursor-pointer ${
                                    uploadingPdf ? 'opacity-50 pointer-events-none' : 'hover:bg-[#3FF5FF]'
                                }`}
                            >
                                {uploadingPdf ? <RefreshCw size={14} className="animate-spin" /> : <Upload size={14} strokeWidth={3} />}
                                {uploadingPdf ? 'Enviando…' : 'Anexar PDF'}
                                <input
                                    type="file"
                                    accept="application/pdf"
                                    className="hidden"
                                    onChange={handlePdfSelected}
                                    disabled={uploadingPdf}
                                />
                            </label>
                        </div>

                        {attachmentError && (
                            <div className="bg-[#C41E3A]/10 border-l-2 border-[#C41E3A] p-4 flex items-center gap-4">
                                <AlertCircle size={16} className="text-[#C41E3A]" />
                                <span className="text-[10px] font-black text-white uppercase tracking-widest">{attachmentError}</span>
                            </div>
                        )}

                        {attachments.length === 0 ? (
                            <div className="bg-[#0D1C32] border border-white/5 p-12 text-center">
                                <FileText size={24} className="text-[#E9C349]/20 mx-auto mb-4" />
                                <p className="text-[10px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest">
                                    Nenhum documento anexado a esta trilha.
                                </p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
                                {attachments.map((attachment) => (
                                    <div key={attachment.id} className="bg-[#0D1C32] border border-white/5 p-6 flex items-center gap-5">
                                        <div className="w-10 h-10 bg-[#041329] border border-white/10 flex items-center justify-center flex-shrink-0">
                                            <FileText size={16} className="text-[#E9C349]" />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <p className="text-[11px] font-black text-white uppercase tracking-widest truncate">
                                                {attachment.file_name}
                                            </p>
                                            <p className="text-[9px] font-bold text-[#D6E3FF]/30 uppercase tracking-widest mt-1">
                                                PDF · {formatFileSize(attachment.file_size_bytes)}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-1 flex-shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => handleOpenAttachment(attachment.id)}
                                                aria-label="Abrir documento"
                                                className="p-3 text-[#00F5FF] hover:bg-white/5 transition-all"
                                            >
                                                <Download size={14} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteAttachment(attachment.id)}
                                                aria-label={
                                                    attachmentDeleteConfirm === attachment.id
                                                        ? 'Confirmar remoção do documento'
                                                        : 'Remover documento'
                                                }
                                                className={`p-3 transition-all ${
                                                    attachmentDeleteConfirm === attachment.id
                                                        ? 'bg-[#C41E3A] text-white hover:bg-[#E62E4D]'
                                                        : 'text-[#C41E3A]/60 hover:text-[#C41E3A] hover:bg-white/5'
                                                }`}
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Modal Overlay */}
            {showForm && (
                <div className="fixed inset-0 z-50 flex items-start justify-center pt-12 pb-8 px-4">
                    {/* Backdrop */}
                    <div
                        className="absolute inset-0 bg-black/80"
                        onClick={!isSubmitting ? handleCancel : undefined}
                    />

                    {/* Panel */}
                    <div className="relative w-full max-w-2xl max-h-[88vh] overflow-y-auto bg-[#0D1C32] border border-white/5 shadow-2xl">
                        <div className="absolute top-0 left-0 w-1 h-full bg-[#E9C349]" />

                        {/* Modal Header */}
                        <div className="flex items-center justify-between pl-8 pr-6 py-6 border-b border-white/5 sticky top-0 bg-[#0D1C32] z-10">
                            <div className="flex items-center gap-4">
                                <div className="w-10 h-10 bg-[#041329] border border-white/10 flex items-center justify-center text-[#E9C349]">
                                    <Settings size={18} />
                                </div>
                                <h2 className="text-sm font-black text-white uppercase tracking-widest">
                                    {editingLesson ? 'Configuração de Aula' : 'Inicialização de Aula'}
                                </h2>
                            </div>
                            <button
                                onClick={handleCancel}
                                disabled={isSubmitting}
                                className="text-[#D6E3FF]/20 hover:text-white transition-colors"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        {/* Form */}
                        <form onSubmit={handleSubmit} className="pl-8 pr-6 py-8 space-y-8">

                            {/* Form Error */}
                            {formError && (
                                <div className="bg-[#C41E3A]/10 border-l-2 border-[#C41E3A] p-4 flex items-center gap-4">
                                    <AlertCircle size={16} className="text-[#C41E3A] flex-shrink-0" />
                                    <span className="text-[10px] font-black text-white uppercase tracking-widest">{formError}</span>
                                </div>
                            )}

                            {/* Título */}
                            <div className="space-y-4">
                                <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                    Nomenclatura da Aula <span className="text-[#C41E3A]">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={formData.title}
                                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                                    className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all"
                                    placeholder="EX: INTRODUÇÃO À CARDIOLOGIA CLÍNICA"
                                    disabled={isSubmitting}
                                    autoFocus
                                />
                            </div>

                            {/* Descrição */}
                            <div className="space-y-4">
                                <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                    Especificação Funcional <span className="text-[#D6E3FF]/20 font-bold">(opcional)</span>
                                </label>
                                <textarea
                                    value={formData.description}
                                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                                    rows={3}
                                    className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all resize-none"
                                    placeholder="DETALHAMENTO TÉCNICO DOS OBJETIVOS DA AULA..."
                                    disabled={isSubmitting}
                                />
                            </div>

                            {/* Módulo */}
                            <div className="space-y-4">
                                <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                    Módulo <span className="text-[#D6E3FF]/20 font-bold">(opcional)</span>
                                </label>
                                <select
                                    value={formData.module_id}
                                    onChange={(e) => handleFormModuleChange(e.target.value)}
                                    className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all"
                                    disabled={isSubmitting}
                                >
                                    <option value="">Geral (sem módulo)</option>
                                    {modules.map(module => (
                                        <option key={module.id} value={module.id}>{module.title}</option>
                                    ))}
                                </select>
                                <p className="text-[9px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest">
                                    Agrupa esta aula dentro da trilha. Ex: módulo “Materiais” com as aulas de desfibrilador, via aérea e carrinho de emergência.
                                </p>
                            </div>

                            {/* Vídeo */}
                            <div className="space-y-4">
                                <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                    Link do Vídeo (YouTube) <span className="text-[#C41E3A]">*</span>
                                </label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none">
                                        <Link size={14} className="text-[#D6E3FF]/20" />
                                    </div>
                                    <input
                                        type="url"
                                        value={formData.video_url}
                                        onChange={(e) => setFormData({ ...formData, video_url: e.target.value })}
                                        className="w-full bg-[#041329] border border-white/5 py-4 pl-10 pr-6 text-[10px] font-black text-white tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all"
                                        placeholder="https://www.youtube.com/watch?v=..."
                                        disabled={isSubmitting}
                                        autoComplete="off"
                                    />
                                </div>
                                <p className="text-[9px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest">
                                    Cole o link do YouTube não listado da aula
                                </p>
                            </div>

                            {/* Duração + Posição */}
                            <div className="grid grid-cols-2 gap-8">
                                <div className="space-y-4">
                                    <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                        Duração <span className="text-[#C41E3A]">*</span>
                                    </label>
                                    <div className="grid grid-cols-2 gap-1">
                                        <div className="space-y-2">
                                            <span className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-widest block">Min</span>
                                            <input
                                                type="number"
                                                min="0"
                                                value={durationMinutes}
                                                onChange={(e) => {
                                                    const m = Math.max(0, parseInt(e.target.value) || 0);
                                                    setFormData({ ...formData, duration_seconds: m * 60 + durationSeconds });
                                                }}
                                                className="w-full bg-[#041329] border border-white/5 py-4 px-4 text-[10px] font-black text-white text-center focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all"
                                                disabled={isSubmitting}
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <span className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-widest block">Seg</span>
                                            <input
                                                type="number"
                                                min="0"
                                                max="59"
                                                value={durationSeconds}
                                                onChange={(e) => {
                                                    const s = Math.min(59, Math.max(0, parseInt(e.target.value) || 0));
                                                    setFormData({ ...formData, duration_seconds: durationMinutes * 60 + s });
                                                }}
                                                className="w-full bg-[#041329] border border-white/5 py-4 px-4 text-[10px] font-black text-white text-center focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all"
                                                disabled={isSubmitting}
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-4">
                                    <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                        Posição na Sequência <span className="text-[#C41E3A]">*</span>
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        value={formData.position}
                                        onChange={(e) => setFormData({ ...formData, position: parseInt(e.target.value) || 0 })}
                                        className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white text-center focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all"
                                        disabled={isSubmitting}
                                    />
                                    <p className="text-[9px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest">Ordem de exibição dentro do módulo</p>
                                </div>
                            </div>

                            {/* TESTS / QUESTIONS — works in both create (drafts) and edit (persisted) modes */}
                            <div className="space-y-6 pt-4 border-t border-white/5">
                                    <div className="flex items-center gap-3">
                                        <HelpCircle size={14} className="text-[#E9C349]" />
                                        <span className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em]">
                                            Avaliações ({questions.length + pendingQuestions.length})
                                        </span>
                                        {!editingLesson && pendingQuestions.length > 0 && (
                                            <span className="text-[9px] font-black text-[#E9C349] uppercase tracking-widest">
                                                · {pendingQuestions.length}{' '}
                                                {pendingQuestions.length === 1 ? 'pendente' : 'pendentes'}
                                            </span>
                                        )}
                                    </div>

                                    {/* Existing + draft questions list */}
                                    {questionsLoading ? (
                                        <div className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-widest">Carregando…</div>
                                    ) : questions.length === 0 && pendingQuestions.length === 0 ? (
                                        <div className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-widest">Nenhuma pergunta cadastrada</div>
                                    ) : (
                                        <div className="space-y-2">
                                            {questions.map((q) => (
                                                <div key={q.id} className="bg-[#041329] border border-white/5 p-4 flex items-start gap-4">
                                                    <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-1 flex-shrink-0 ${q.type === 'pre' ? 'bg-[#00F5FF]/10 text-[#00F5FF]' : 'bg-[#E9C349]/10 text-[#E9C349]'}`}>
                                                        {q.type}
                                                    </span>
                                                    <div className="flex-1 min-w-0">
                                                        <p className="text-[10px] font-black text-white uppercase tracking-widest line-clamp-2 mb-2">{q.question_text}</p>
                                                        <p className="text-[9px] font-bold text-[#D6E3FF]/40 uppercase tracking-widest">
                                                            {q.options.length} alternativas · correta: {String.fromCharCode(65 + q.correct_option_index)}
                                                        </p>
                                                    </div>
                                                    <div className="flex items-center gap-1 flex-shrink-0">
                                                        <button type="button" onClick={() => handleEditQuestion(q)} className="p-2 text-[#00F5FF] hover:bg-white/5"><Edit3 size={12} /></button>
                                                        <button type="button" onClick={() => handleDeleteQuestion(q.id)} className="p-2 text-[#C41E3A]/60 hover:text-[#C41E3A] hover:bg-white/5"><Trash2 size={12} /></button>
                                                    </div>
                                                </div>
                                            ))}
                                            {pendingQuestions.map((d) => (
                                                <div key={d.draftId} className="bg-[#041329] border border-dashed border-[#E9C349]/30 p-4 flex items-start gap-4">
                                                    <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-1 flex-shrink-0 ${d.type === 'pre' ? 'bg-[#00F5FF]/10 text-[#00F5FF]' : 'bg-[#E9C349]/10 text-[#E9C349]'}`}>
                                                        {d.type}
                                                    </span>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="flex items-center gap-2 mb-1">
                                                            <p className="text-[10px] font-black text-white uppercase tracking-widest line-clamp-2">{d.question_text}</p>
                                                            <span className="text-[8px] font-black text-[#E9C349] uppercase tracking-widest flex-shrink-0">Rascunho</span>
                                                        </div>
                                                        <p className="text-[9px] font-bold text-[#D6E3FF]/40 uppercase tracking-widest">
                                                            {d.options.length} alternativas · correta: {String.fromCharCode(65 + d.correct_option_index)}
                                                        </p>
                                                    </div>
                                                    <div className="flex items-center gap-1 flex-shrink-0">
                                                        <button type="button" onClick={() => handleEditDraft(d)} className="p-2 text-[#00F5FF] hover:bg-white/5"><Edit3 size={12} /></button>
                                                        <button type="button" onClick={() => handleDeleteDraft(d.draftId)} className="p-2 text-[#C41E3A]/60 hover:text-[#C41E3A] hover:bg-white/5"><Trash2 size={12} /></button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {/* Question draft form */}
                                    <div className="bg-[#041329] border border-white/10 p-6 space-y-5">
                                        <div className="flex items-center justify-between">
                                            <span className="text-[9px] font-black text-[#E9C349] uppercase tracking-[0.2em]">
                                                {(editingQuestionId || editingDraftId) ? 'Atualizar Pergunta' : 'Nova Pergunta'}
                                            </span>
                                            {(editingQuestionId || editingDraftId) && (
                                                <button type="button" onClick={resetQuestionDraft} className="text-[9px] font-black text-[#D6E3FF]/40 uppercase tracking-widest hover:text-white">
                                                    Cancelar Edição
                                                </button>
                                            )}
                                        </div>

                                        {questionError && (
                                            <div className="bg-[#C41E3A]/10 border-l-2 border-[#C41E3A] p-3 flex items-center gap-3">
                                                <AlertCircle size={12} className="text-[#C41E3A]" />
                                                <span className="text-[9px] font-black text-white uppercase tracking-widest">{questionError}</span>
                                            </div>
                                        )}

                                        {/* Type selector */}
                                        <div className="grid grid-cols-2 gap-1">
                                            {(['pre', 'post'] as QuestionType[]).map((t) => (
                                                <button
                                                    key={t}
                                                    type="button"
                                                    onClick={() => setQuestionDraft({ ...questionDraft, type: t })}
                                                    className={`py-3 text-[9px] font-black uppercase tracking-widest transition-all ${questionDraft.type === t ? 'bg-[#E9C349] text-[#041329]' : 'bg-[#0D1C32] text-[#D6E3FF]/40 hover:text-white'}`}
                                                >
                                                    {t === 'pre' ? 'Pré-Teste' : 'Pós-Teste'}
                                                </button>
                                            ))}
                                        </div>

                                        {/* Question text */}
                                        <textarea
                                            value={questionDraft.question_text}
                                            onChange={(e) => setQuestionDraft({ ...questionDraft, question_text: e.target.value })}
                                            rows={2}
                                            placeholder="DIGITE O ENUNCIADO DA PERGUNTA…"
                                            className="w-full bg-[#0D1C32] border border-white/5 py-3 px-4 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none resize-none"
                                        />

                                        {/* Options */}
                                        <div className="space-y-2">
                                            <div className="flex items-center justify-between">
                                                <span className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-widest">Alternativas (marque a correta)</span>
                                                {questionDraft.options.length < 6 && (
                                                    <button type="button" onClick={() => setQuestionDraft({ ...questionDraft, options: [...questionDraft.options, ''] })} className="text-[9px] font-black text-[#00F5FF] uppercase tracking-widest hover:underline">
                                                        + Adicionar
                                                    </button>
                                                )}
                                            </div>
                                            {questionDraft.options.map((opt, idx) => (
                                                <div key={idx} className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => setQuestionDraft({ ...questionDraft, correct_option_index: idx })}
                                                        className={`w-8 h-8 flex items-center justify-center text-[9px] font-black uppercase transition-all flex-shrink-0 ${questionDraft.correct_option_index === idx ? 'bg-[#00F5FF] text-[#041329]' : 'bg-[#0D1C32] text-[#D6E3FF]/40 hover:text-white'}`}
                                                    >
                                                        {String.fromCharCode(65 + idx)}
                                                    </button>
                                                    <input
                                                        type="text"
                                                        value={opt}
                                                        onChange={(e) => {
                                                            const next = [...questionDraft.options];
                                                            next[idx] = e.target.value;
                                                            setQuestionDraft({ ...questionDraft, options: next });
                                                        }}
                                                        placeholder={`ALTERNATIVA ${String.fromCharCode(65 + idx)}`}
                                                        className="flex-1 bg-[#0D1C32] border border-white/5 py-2 px-3 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none"
                                                    />
                                                    {questionDraft.options.length > 2 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                const next = questionDraft.options.filter((_, i) => i !== idx);
                                                                const newCorrect = questionDraft.correct_option_index >= next.length ? next.length - 1 : questionDraft.correct_option_index;
                                                                setQuestionDraft({ ...questionDraft, options: next, correct_option_index: newCorrect });
                                                            }}
                                                            className="p-1 text-[#C41E3A]/60 hover:text-[#C41E3A]"
                                                        >
                                                            <X size={12} />
                                                        </button>
                                                    )}
                                                </div>
                                            ))}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={handleSubmitQuestion}
                                            disabled={questionSubmitting}
                                            className="w-full py-3 bg-[#00F5FF] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#3FF5FF] transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                                        >
                                            {questionSubmitting ? <RefreshCw size={12} className="animate-spin" /> : <Save size={12} />}
                                            {(editingQuestionId || editingDraftId) ? 'Atualizar' : 'Adicionar'} Pergunta
                                        </button>
                                    </div>
                                </div>

                            {/* Actions */}
                            <div className="flex gap-4 pt-4">
                                <button
                                    type="button"
                                    onClick={handleCancel}
                                    disabled={isSubmitting}
                                    className="flex-1 px-8 py-4 bg-[#1C2A41] text-white text-[9px] font-black uppercase tracking-widest hover:bg-[#253551] transition-all"
                                >
                                    Abortar
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmitting}
                                    className="flex-1 px-8 py-4 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all flex items-center justify-center gap-3 disabled:opacity-50"
                                >
                                    {isSubmitting && (
                                        <RefreshCw size={12} className="animate-spin" />
                                    )}
                                    {isSubmitting
                                        ? 'Processando...'
                                        : editingLesson
                                        ? 'Confirmar Updates'
                                        : 'Efetivar Registro'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Module Modal */}
            {showModuleForm && (
                <div className="fixed inset-0 z-50 flex items-start justify-center pt-24 pb-8 px-4">
                    <div
                        className="absolute inset-0 bg-black/80"
                        onClick={!moduleSubmitting ? () => setShowModuleForm(false) : undefined}
                    />

                    <div className="relative w-full max-w-lg bg-[#0D1C32] border border-white/5 shadow-2xl">
                        <div className="absolute top-0 left-0 w-1 h-full bg-[#E9C349]" />

                        <div className="flex items-center justify-between pl-8 pr-6 py-6 border-b border-white/5">
                            <div className="flex items-center gap-4">
                                <div className="w-10 h-10 bg-[#041329] border border-white/10 flex items-center justify-center text-[#E9C349]">
                                    <Settings size={18} />
                                </div>
                                <h2 className="text-sm font-black text-white uppercase tracking-widest">
                                    {editingModule ? 'Configuração de Módulo' : 'Novo Módulo'}
                                </h2>
                            </div>
                            <button
                                onClick={() => setShowModuleForm(false)}
                                disabled={moduleSubmitting}
                                className="text-[#D6E3FF]/20 hover:text-white transition-colors"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <form onSubmit={handleSubmitModule} className="pl-8 pr-6 py-8 space-y-8">
                            {moduleFormError && (
                                <div className="bg-[#C41E3A]/10 border-l-2 border-[#C41E3A] p-4 flex items-center gap-4">
                                    <AlertCircle size={16} className="text-[#C41E3A] flex-shrink-0" />
                                    <span className="text-[10px] font-black text-white uppercase tracking-widest">{moduleFormError}</span>
                                </div>
                            )}

                            <div className="space-y-4">
                                <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                    Nome do Módulo <span className="text-[#C41E3A]">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={moduleFormData.title}
                                    onChange={(e) => setModuleFormData({ ...moduleFormData, title: e.target.value })}
                                    className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all"
                                    placeholder="EX: MATERIAIS"
                                    disabled={moduleSubmitting}
                                    autoFocus
                                />
                            </div>

                            <div className="space-y-4">
                                <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                    Descrição <span className="text-[#D6E3FF]/20 font-bold">(opcional)</span>
                                </label>
                                <textarea
                                    value={moduleFormData.description}
                                    onChange={(e) => setModuleFormData({ ...moduleFormData, description: e.target.value })}
                                    rows={3}
                                    className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all resize-none"
                                    placeholder="O QUE ESTE MÓDULO AGRUPA..."
                                    disabled={moduleSubmitting}
                                />
                            </div>

                            <div className="flex gap-1">
                                <button
                                    type="button"
                                    onClick={() => setShowModuleForm(false)}
                                    disabled={moduleSubmitting}
                                    className="px-8 py-4 bg-[#0A192F] border border-white/5 text-[9px] font-black text-[#D6E3FF]/50 uppercase tracking-widest hover:text-white transition-all disabled:opacity-50"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="submit"
                                    disabled={moduleSubmitting}
                                    className="flex-1 px-8 py-4 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all flex items-center justify-center gap-3 disabled:opacity-50"
                                >
                                    {moduleSubmitting && <RefreshCw size={12} className="animate-spin" />}
                                    {moduleSubmitting ? 'Processando...' : editingModule ? 'Confirmar' : 'Criar Módulo'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </DashboardLayout>
    );
}
