'use client';

import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { DashboardLayout } from '@/components/DashboardLayout';
import { trackApi, lessonApi } from '@/lib/api';
import { Track, Lesson } from '@/types';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
    Plus, Edit3, Trash2, Play, RefreshCw, Settings, ChevronLeft,
    CheckCircle2, AlertCircle, Clock, Upload, X, Film,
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
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [showForm, setShowForm] = useState(false);
    const [editingLesson, setEditingLesson] = useState<Lesson | null>(null);
    const [formData, setFormData] = useState({
        title: '',
        description: '',
        video_url: '',
        duration_seconds: 0,
        position: 0,
    });
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
    const [successMsg, setSuccessMsg] = useState<string | null>(null);
    const [formError, setFormError] = useState<string | null>(null);

    const [videoFile, setVideoFile] = useState<File | null>(null);
    const [uploadProgress, setUploadProgress] = useState(0);
    const [isUploading, setIsUploading] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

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
            const [trackData, lessonsData] = await Promise.all([
                trackApi.getById(trackId),
                lessonApi.getByTrack(trackId),
            ]);
            setTrack(trackData);
            setLessons(lessonsData.filter(l => !l.deleted_at).sort((a, b) => a.position - b.position));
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

    const handleCreate = () => {
        setEditingLesson(null);
        const nextPosition = lessons.length > 0 ? Math.max(...lessons.map(l => l.position)) + 1 : 1;
        setFormData({ title: '', description: '', video_url: '', duration_seconds: 0, position: nextPosition });
        setVideoFile(null);
        setUploadProgress(0);
        setFormError(null);
        setShowForm(true);
    };

    const handleEdit = (lesson: Lesson) => {
        setEditingLesson(lesson);
        setFormData({
            title: lesson.title,
            description: lesson.description || '',
            video_url: lesson.video_url,
            duration_seconds: lesson.duration_seconds,
            position: lesson.position,
        });
        setVideoFile(null);
        setFormError(null);
        setShowForm(true);
    };

    const uploadVideoToSupabase = async (file: File): Promise<string> => {
        if (!isSupabaseConfigured()) throw new Error('Supabase não está configurado.');
        const fileExt = file.name.split('.').pop()?.toLowerCase() || 'mp4';
        const fileName = `${trackId}/${Date.now()}_${Math.random().toString(36).slice(2)}.${fileExt}`;
        setIsUploading(true);
        setUploadProgress(0);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session?.access_token) throw new Error('Sessão expirada. Faça login novamente.');
            const API_BASE = process.env.NEXT_PUBLIC_API_URL || '';
            const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;

            // Step 1: Get presigned upload token from backend (service client — bypasses RLS)
            const presignRes = await fetch(`${API_BASE}/api/upload/video-presigned`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${session.access_token}`,
                },
                body: JSON.stringify({ path: fileName }),
            });
            if (!presignRes.ok) {
                const err = await presignRes.text();
                throw new Error(`Falha ao obter token de upload: ${err}`);
            }
            const { token } = await presignRes.json();

            // Step 2: Construct upload URL directly (avoids storage3 double-slash bug in signed_url)
            // Supabase presigned upload: PUT /storage/v1/object/upload/sign/{bucket}/{path}?token={token}
            const uploadUrl = `${SUPABASE_URL}/storage/v1/object/upload/sign/videos/${fileName}?token=${token}`;

            // Step 3: Upload using FormData — matches Supabase JS client behavior for presigned uploads
            const formData = new FormData();
            formData.append('cacheControl', '3600');
            formData.append('', file);  // empty string key — required by Supabase Storage

            await new Promise<void>((resolve, reject) => {
                const xhr = new XMLHttpRequest();
                xhr.open('PUT', uploadUrl);
                // Do NOT set Content-Type — browser sets multipart/form-data with correct boundary
                xhr.upload.onprogress = (event) => {
                    if (event.lengthComputable) setUploadProgress(Math.round((event.loaded / event.total) * 100));
                };
                xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload falhou: ${xhr.status} ${xhr.responseText}`));
                xhr.onerror = () => reject(new Error('Erro de rede durante upload'));
                xhr.send(formData);
            });

            // Step 4: Get signed read URL from backend (1 year validity)
            const signRes = await fetch(`${API_BASE}/api/upload/sign-video`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${session.access_token}`,
                },
                body: JSON.stringify({ path: fileName }),
            });
            if (!signRes.ok) throw new Error('Falha ao gerar URL de leitura do vídeo');
            const { url } = await signRes.json();
            return url;
        } finally {
            setIsUploading(false);
        }
    };

    const handleVideoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!['video/mp4', 'video/webm', 'video/ogg'].includes(file.type)) {
            setFormError('Formato inválido. Use .mp4, .webm ou .ogg');
            return;
        }
        if (file.size > 700 * 1024 * 1024) {
            setFormError('Ficheiro muito grande. Máximo: 700MB');
            return;
        }
        setVideoFile(file);
        setFormError(null);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.title.trim()) { setFormError('Título é obrigatório'); return; }
        if (!editingLesson && !videoFile && !formData.video_url.trim()) {
            setFormError('Selecione um ficheiro de vídeo ou insira uma URL'); return;
        }
        if (formData.duration_seconds <= 0) { setFormError('Duração deve ser maior que zero'); return; }
        const duplicate = lessons.find(l => l.position === formData.position && l.id !== editingLesson?.id);
        if (duplicate) { setFormError(`Já existe uma aula na posição ${formData.position}`); return; }

        setIsSubmitting(true);
        setFormError(null);
        try {
            let videoUrl = formData.video_url;
            if (videoFile) videoUrl = await uploadVideoToSupabase(videoFile);
            const lessonData = {
                track_id: String(trackId),
                title: formData.title.trim(),
                description: formData.description?.trim() || '',
                video_url: videoUrl.trim(),
                duration_seconds: Number(formData.duration_seconds),
                position: Number(formData.position),
            };
            if (editingLesson) {
                await lessonApi.update(editingLesson.id, lessonData);
                setSuccessMsg('MÓDULO ATUALIZADO NO CORE');
            } else {
                await lessonApi.create(lessonData);
                setSuccessMsg('NOVO MÓDULO REGISTRADO');
            }
            setShowForm(false);
            setFormData({ title: '', description: '', video_url: '', duration_seconds: 0, position: 0 });
            setEditingLesson(null);
            setVideoFile(null);
            setUploadProgress(0);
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
            setSuccessMsg('MÓDULO REMOVIDO DO REGISTRO');
            fetchTrackAndLessons();
            setTimeout(() => setSuccessMsg(null), 3000);
        } catch (err: any) {
            setError(err.message || 'Erro ao excluir aula');
        }
    };

    const handleCancel = () => {
        setShowForm(false);
        setFormData({ title: '', description: '', video_url: '', duration_seconds: 0, position: 0 });
        setEditingLesson(null);
        setVideoFile(null);
        setFormError(null);
    };

    const formatDuration = (seconds: number) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m}:${s.toString().padStart(2, '0')}`;
    };

    const durationMinutes = Math.floor((formData.duration_seconds || 0) / 60);
    const durationSeconds = (formData.duration_seconds || 0) % 60;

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
                            {track?.title || 'Gerenciar'} <span className="text-[#E9C349]">Módulos</span>
                        </h1>
                        <p className="text-[#D6E3FF]/40 text-sm font-bold uppercase tracking-widest leading-relaxed max-w-2xl">
                            Conteúdo educacional desta trilha clínica. Gerencie os módulos de treinamento e sua sequência de exibição.
                        </p>
                    </div>

                    <button
                        onClick={handleCreate}
                        className="flex items-center justify-center gap-3 px-8 py-4 bg-[#E9C349] text-[#041329] text-[10px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all transform hover:-translate-y-0.5 active:translate-y-0"
                    >
                        <Plus size={14} strokeWidth={3} />
                        Registrar Módulo
                    </button>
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
                ) : lessons.length === 0 ? (
                    <div className="bg-[#0D1C32] border border-white/5 p-24 text-center">
                        <div className="w-16 h-16 bg-[#041329] border border-white/10 flex items-center justify-center mx-auto mb-6">
                            <Film size={30} className="text-[#E9C349]/20" />
                        </div>
                        <h3 className="text-xs font-black text-white uppercase tracking-[0.4em] mb-4">Module Registry Empty</h3>
                        <p className="text-[10px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest mb-10">
                            Nenhum módulo clínico registrado nesta trilha.
                        </p>
                        <button
                            onClick={handleCreate}
                            className="px-10 py-3 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all"
                        >
                            Iniciar Registro Pioneiro
                        </button>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
                        {lessons.map((lesson) => (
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
                        ))}
                    </div>
                )}

                {lessons.length > 0 && (
                    <p className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-[0.3em] text-center pb-4">
                        {lessons.length} {lessons.length === 1 ? 'módulo' : 'módulos'} no registro desta trilha
                    </p>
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
                                    {editingLesson ? 'Configuração de Módulo' : 'Inicialização de Módulo'}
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
                                    Nomenclatura do Módulo <span className="text-[#C41E3A]">*</span>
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
                                    placeholder="DETALHAMENTO TÉCNICO DOS OBJETIVOS DO MÓDULO..."
                                    disabled={isSubmitting}
                                />
                            </div>

                            {/* Vídeo */}
                            <div className="space-y-4">
                                <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">
                                    Arquivo de Vídeo <span className="text-[#C41E3A]">*</span>
                                </label>

                                {/* Upload zone */}
                                <div
                                    className={`border border-dashed p-8 text-center cursor-pointer transition-all ${
                                        videoFile
                                            ? 'border-[#E9C349]/40 bg-[#E9C349]/5'
                                            : 'border-white/10 hover:border-[#E9C349]/20 hover:bg-[#E9C349]/5'
                                    }`}
                                    onClick={() => !isSubmitting && !isUploading && fileInputRef.current?.click()}
                                >
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept="video/mp4,video/webm,video/ogg"
                                        onChange={handleVideoFileChange}
                                        className="hidden"
                                        disabled={isSubmitting || isUploading}
                                    />
                                    {videoFile ? (
                                        <div className="space-y-2">
                                            <div className="w-10 h-10 mx-auto bg-[#041329] border border-[#E9C349]/20 flex items-center justify-center">
                                                <CheckCircle2 size={18} className="text-[#E9C349]" />
                                            </div>
                                            <p className="text-[10px] font-black text-[#E9C349] uppercase tracking-widest truncate max-w-xs mx-auto">{videoFile.name}</p>
                                            <p className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-widest">{(videoFile.size / (1024 * 1024)).toFixed(1)} MB</p>
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); setVideoFile(null); }}
                                                className="text-[9px] font-black text-[#D6E3FF]/30 hover:text-[#C41E3A] uppercase tracking-widest transition-colors"
                                            >
                                                Remover Arquivo
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="space-y-3">
                                            <div className="w-10 h-10 mx-auto bg-[#041329] border border-white/10 flex items-center justify-center">
                                                <Upload size={18} className="text-[#D6E3FF]/20" />
                                            </div>
                                            <p className="text-[10px] font-black text-white uppercase tracking-widest">
                                                Selecionar Arquivo
                                            </p>
                                            <p className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-widest">.mp4 · .webm · .ogg — Máx. 700MB</p>
                                        </div>
                                    )}
                                </div>

                                {/* Upload progress */}
                                {isUploading && (
                                    <div className="space-y-2">
                                        <div className="flex justify-between">
                                            <span className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-widest">Transmitindo payload...</span>
                                            <span className="text-[9px] font-black text-[#E9C349] uppercase tracking-widest">{uploadProgress}%</span>
                                        </div>
                                        <div className="w-full h-0.5 bg-[#041329]">
                                            <div
                                                className="h-full bg-[#E9C349] transition-all duration-300"
                                                style={{ width: `${uploadProgress}%` }}
                                            />
                                        </div>
                                    </div>
                                )}

                                {/* URL alternativa */}
                                {!videoFile && (
                                    <div className="space-y-4">
                                        <label className="text-[9px] font-black text-[#D6E3FF]/20 uppercase tracking-[0.2em] block">
                                            Ou URL Direta de Vídeo
                                        </label>
                                        <input
                                            type="url"
                                            value={formData.video_url}
                                            onChange={(e) => setFormData({ ...formData, video_url: e.target.value })}
                                            className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 focus:outline-none transition-all"
                                            placeholder="https://storage.example.com/video.mp4"
                                            disabled={isSubmitting}
                                        />
                                    </div>
                                )}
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
                                    <p className="text-[9px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest">Ordem de exibição na trilha</p>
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
                                    disabled={isSubmitting || isUploading}
                                    className="flex-1 px-8 py-4 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all flex items-center justify-center gap-3 disabled:opacity-50"
                                >
                                    {(isSubmitting || isUploading) && (
                                        <RefreshCw size={12} className="animate-spin" />
                                    )}
                                    {isUploading
                                        ? `Enviando ${uploadProgress}%`
                                        : isSubmitting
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
        </DashboardLayout>
    );
}
