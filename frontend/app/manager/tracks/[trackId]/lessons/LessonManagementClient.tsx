'use client';

import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { DashboardLayout } from '@/components/DashboardLayout';
import { trackApi, lessonApi } from '@/lib/api';
import { Track, Lesson } from '@/types';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

function SkeletonLesson() {
    return (
        <div className="card p-4 flex items-start gap-4">
            <div className="skeleton w-12 h-12 rounded-lg flex-shrink-0" />
            <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-1/2" />
                <div className="skeleton h-3 w-3/4" />
                <div className="skeleton h-3 w-1/3" />
            </div>
            <div className="flex gap-2">
                <div className="skeleton h-9 w-16 rounded-lg" />
                <div className="skeleton h-9 w-16 rounded-lg" />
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

    // Video upload state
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

    // Lock body scroll when modal open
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
        if (!isSupabaseConfigured()) {
            throw new Error('Supabase não está configurado.');
        }
        const fileExt = file.name.split('.').pop()?.toLowerCase() || 'mp4';
        const fileName = `${trackId}/${Date.now()}_${Math.random().toString(36).slice(2)}.${fileExt}`;
        setIsUploading(true);
        setUploadProgress(0);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session?.access_token) throw new Error('Sessão expirada. Faça login novamente.');
            const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
            const uploadUrl = `${supabaseUrl}/storage/v1/object/videos/${fileName}`;
            await new Promise<void>((resolve, reject) => {
                const xhr = new XMLHttpRequest();
                xhr.open('POST', uploadUrl);
                xhr.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
                xhr.setRequestHeader('x-upsert', 'true');
                xhr.upload.onprogress = (event) => {
                    if (event.lengthComputable) {
                        setUploadProgress(Math.round((event.loaded / event.total) * 100));
                    }
                };
                xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload falhou: ${xhr.statusText}`));
                xhr.onerror = () => reject(new Error('Erro de rede durante upload'));
                xhr.send(file);
            });
            const { data: signedData, error: signError } = await supabase.storage
                .from('videos').createSignedUrl(fileName, 60 * 60 * 24 * 365);
            if (signError || !signedData?.signedUrl) {
                const { data: publicData } = supabase.storage.from('videos').getPublicUrl(fileName);
                return publicData.publicUrl;
            }
            return signedData.signedUrl;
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
        if (file.size > 500 * 1024 * 1024) {
            setFormError('Ficheiro muito grande. Máximo: 500MB');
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
                setSuccessMsg('Aula atualizada com sucesso');
            } else {
                await lessonApi.create(lessonData);
                setSuccessMsg('Aula criada com sucesso');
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
            setSuccessMsg('Aula excluída');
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
            <div className="max-w-4xl mx-auto space-y-6">
                {/* Header */}
                <div className="page-header">
                    <div className="flex items-center gap-3">
                        <button
                            onClick={() => router.push('/manager/tracks')}
                            className="p-2 rounded-lg border border-white/10 text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors"
                            aria-label="Voltar"
                        >
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                            </svg>
                        </button>
                        <div>
                            <h1 className="page-title">{track?.title || 'Gerenciar Aulas'}</h1>
                            <p className="page-subtitle">Aulas desta trilha</p>
                        </div>
                    </div>
                    <button onClick={handleCreate} className="btn-primary">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                        </svg>
                        Nova Aula
                    </button>
                </div>

                {/* Success toast */}
                {successMsg && (
                    <div className="flex items-center gap-3 p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-lg text-emerald-400 text-sm">
                        <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                        </svg>
                        {successMsg}
                    </div>
                )}

                {/* Page-level error */}
                {error && (
                    <div className="alert-error">
                        <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                        </svg>
                        <div>
                            <p>{error}</p>
                            <button onClick={() => fetchTrackAndLessons()} className="mt-1 text-red-300 hover:text-red-200 underline text-xs">Tentar novamente</button>
                        </div>
                    </div>
                )}

                {/* Lesson List */}
                {isLoading ? (
                    <div className="space-y-3">
                        {[1, 2, 3].map(i => <SkeletonLesson key={i} />)}
                    </div>
                ) : lessons.length === 0 ? (
                    <div className="card">
                        <div className="empty-state">
                            <svg className="empty-state-icon" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z" />
                            </svg>
                            <p className="empty-state-title">Nenhuma aula ainda</p>
                            <p className="empty-state-text">Crie a primeira aula desta trilha</p>
                            <button onClick={handleCreate} className="btn-primary">
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                                </svg>
                                Criar Primeira Aula
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {lessons.map((lesson) => (
                            <div key={lesson.id} className="card p-4">
                                <div className="flex items-start gap-4">
                                    <div className="flex-shrink-0 w-11 h-11 bg-blue-600/15 border border-blue-500/20 rounded-lg flex items-center justify-center">
                                        <span className="text-sm font-bold text-blue-400">{lesson.position}</span>
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <h3 className="text-sm font-semibold text-slate-100 leading-snug">{lesson.title}</h3>
                                        {lesson.description && (
                                            <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{lesson.description}</p>
                                        )}
                                        <div className="flex items-center gap-4 mt-1.5">
                                            <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                                {formatDuration(lesson.duration_seconds)}
                                            </span>
                                            <span className="inline-flex items-center gap-1 text-xs text-slate-500 truncate max-w-[240px]">
                                                <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z" />
                                                </svg>
                                                <span className="truncate">{lesson.video_url}</span>
                                            </span>
                                        </div>
                                    </div>
                                    <div className="flex gap-2 flex-shrink-0">
                                        <button
                                            onClick={() => handleEdit(lesson)}
                                            className="px-3 py-1.5 text-xs font-medium bg-blue-600/15 text-blue-400 border border-blue-500/20 rounded-lg hover:bg-blue-600/25 transition-colors"
                                        >
                                            Editar
                                        </button>
                                        <button
                                            onClick={() => handleDelete(lesson.id)}
                                            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${deleteConfirm === lesson.id
                                                ? 'bg-red-600 text-white border-red-500 hover:bg-red-700'
                                                : 'bg-white/5 text-slate-400 border-white/10 hover:text-red-400 hover:border-red-500/30'}`}
                                        >
                                            {deleteConfirm === lesson.id ? 'Confirmar?' : 'Excluir'}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                        <p className="text-xs text-slate-500 text-center pb-4">
                            {lessons.length} {lessons.length === 1 ? 'aula' : 'aulas'} nesta trilha
                        </p>
                    </div>
                )}
            </div>

            {/* Modal overlay */}
            {showForm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                    {/* Backdrop */}
                    <div
                        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
                        onClick={!isSubmitting ? handleCancel : undefined}
                    />

                    {/* Modal panel */}
                    <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-900 border border-white/10 shadow-2xl">
                        {/* Modal header */}
                        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 sticky top-0 bg-slate-900 z-10">
                            <div>
                                <h2 className="text-base font-semibold text-slate-100">
                                    {editingLesson ? 'Editar Aula' : 'Nova Aula'}
                                </h2>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    {track?.title}
                                </p>
                            </div>
                            <button
                                onClick={handleCancel}
                                disabled={isSubmitting}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors"
                            >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>

                        {/* Form */}
                        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-5">
                            {/* Form error */}
                            {formError && (
                                <div className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-sm">
                                    <svg className="w-4 h-4 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                                    </svg>
                                    {formError}
                                </div>
                            )}

                            {/* Título */}
                            <div className="space-y-1.5">
                                <label htmlFor="title" className="block text-sm font-medium text-slate-300">
                                    Título <span className="text-red-400">*</span>
                                </label>
                                <input
                                    id="title"
                                    type="text"
                                    value={formData.title}
                                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                                    className="form-input"
                                    placeholder="Ex: Introdução à Cardiologia"
                                    disabled={isSubmitting}
                                    autoFocus
                                />
                            </div>

                            {/* Descrição */}
                            <div className="space-y-1.5">
                                <label htmlFor="description" className="block text-sm font-medium text-slate-300">
                                    Descrição <span className="text-slate-500 font-normal">(opcional)</span>
                                </label>
                                <textarea
                                    id="description"
                                    value={formData.description}
                                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                                    rows={3}
                                    className="form-input resize-none"
                                    placeholder="Breve descrição do conteúdo da aula"
                                    disabled={isSubmitting}
                                />
                            </div>

                            {/* Vídeo */}
                            <div className="space-y-1.5">
                                <label className="block text-sm font-medium text-slate-300">
                                    Vídeo da Aula <span className="text-red-400">*</span>
                                </label>

                                {/* Upload zone */}
                                <div
                                    className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-all ${videoFile
                                        ? 'border-emerald-500/40 bg-emerald-500/5'
                                        : 'border-white/10 hover:border-blue-500/40 hover:bg-blue-500/5'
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
                                        <div className="space-y-1">
                                            <div className="w-8 h-8 mx-auto rounded-full bg-emerald-500/15 flex items-center justify-center">
                                                <svg className="w-4 h-4 text-emerald-400" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                                                </svg>
                                            </div>
                                            <p className="text-sm font-medium text-emerald-400 truncate max-w-xs mx-auto">{videoFile.name}</p>
                                            <p className="text-xs text-slate-500">{(videoFile.size / (1024 * 1024)).toFixed(1)} MB</p>
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); setVideoFile(null); }}
                                                className="text-xs text-slate-500 hover:text-slate-300 underline"
                                            >
                                                Remover
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="space-y-2">
                                            <svg className="w-8 h-8 mx-auto text-slate-500" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                                            </svg>
                                            <p className="text-sm text-slate-400">Clique para selecionar <span className="text-slate-300 font-medium">.mp4, .webm ou .ogg</span></p>
                                            <p className="text-xs text-slate-600">Máximo: 500MB</p>
                                        </div>
                                    )}
                                </div>

                                {/* Upload progress */}
                                {isUploading && (
                                    <div className="space-y-1">
                                        <div className="flex justify-between text-xs text-slate-400">
                                            <span>Enviando vídeo...</span>
                                            <span>{uploadProgress}%</span>
                                        </div>
                                        <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
                                            <div
                                                className="h-full bg-blue-500 rounded-full transition-all duration-300"
                                                style={{ width: `${uploadProgress}%` }}
                                            />
                                        </div>
                                    </div>
                                )}

                                {/* URL alternativa */}
                                {!videoFile && (
                                    <div className="space-y-1.5">
                                        <label htmlFor="video_url" className="block text-xs font-medium text-slate-500">
                                            Ou insira uma URL directa:
                                        </label>
                                        <input
                                            id="video_url"
                                            type="url"
                                            value={formData.video_url}
                                            onChange={(e) => setFormData({ ...formData, video_url: e.target.value })}
                                            className="form-input"
                                            placeholder="https://storage.example.com/video.mp4"
                                            disabled={isSubmitting}
                                        />
                                    </div>
                                )}
                            </div>

                            {/* Duração + Posição */}
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                    <label className="block text-sm font-medium text-slate-300">
                                        Duração <span className="text-red-400">*</span>
                                    </label>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div className="space-y-1">
                                            <span className="block text-xs text-slate-500">Minutos</span>
                                            <input
                                                type="number"
                                                min="0"
                                                value={durationMinutes}
                                                onChange={(e) => {
                                                    const m = Math.max(0, parseInt(e.target.value) || 0);
                                                    setFormData({ ...formData, duration_seconds: m * 60 + durationSeconds });
                                                }}
                                                className="form-input"
                                                disabled={isSubmitting}
                                                placeholder="0"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <span className="block text-xs text-slate-500">Segundos</span>
                                            <input
                                                type="number"
                                                min="0"
                                                max="59"
                                                value={durationSeconds}
                                                onChange={(e) => {
                                                    const s = Math.min(59, Math.max(0, parseInt(e.target.value) || 0));
                                                    setFormData({ ...formData, duration_seconds: durationMinutes * 60 + s });
                                                }}
                                                className="form-input"
                                                disabled={isSubmitting}
                                                placeholder="0"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <label htmlFor="position" className="block text-sm font-medium text-slate-300">
                                        Posição <span className="text-red-400">*</span>
                                    </label>
                                    <input
                                        id="position"
                                        type="number"
                                        min="0"
                                        value={formData.position}
                                        onChange={(e) => setFormData({ ...formData, position: parseInt(e.target.value) || 0 })}
                                        className="form-input"
                                        disabled={isSubmitting}
                                    />
                                    <p className="text-xs text-slate-600">Ordem de exibição na trilha</p>
                                </div>
                            </div>

                            {/* Actions */}
                            <div className="flex gap-3 pt-1">
                                <button
                                    type="button"
                                    onClick={handleCancel}
                                    disabled={isSubmitting}
                                    className="btn-secondary flex-1 justify-center"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmitting || isUploading}
                                    className="btn-primary flex-1 justify-center"
                                >
                                    {isSubmitting || isUploading ? (
                                        <>
                                            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                            {isUploading ? `Enviando ${uploadProgress}%` : 'Salvando...'}
                                        </>
                                    ) : (
                                        editingLesson ? 'Salvar Alterações' : 'Criar Aula'
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </DashboardLayout>
    );
}
