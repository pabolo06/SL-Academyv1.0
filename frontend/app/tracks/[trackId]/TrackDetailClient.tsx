'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { trackApi, trackAttachmentApi, trackModuleApi, lessonApi, testAttemptApi } from '@/lib/api';
import { Track, TrackAttachment, TrackModule, Lesson } from '@/types';
import { motion } from 'framer-motion';

import { ArrowLeft, Clock, Play, ChevronRight, BookOpen, Lock, CheckCircle2, AlertCircle, FileText, Download } from 'lucide-react';

function SkeletonLesson() {
    return (
        <div className="bg-white dark:bg-[#0d1c32] rounded-3xl p-6 flex flex-col md:flex-row md:items-center gap-6 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] border border-transparent dark:border-white/5 animate-pulse mt-4">
            <div className="w-14 h-14 bg-[#f2f4f6] dark:bg-[#041329] rounded-xl flex-shrink-0" />
            <div className="flex-1 space-y-3 pt-1 w-full">
                <div className="h-3 bg-[#e2e8f0] dark:bg-white/5 w-1/3 rounded" />
                <div className="h-4 bg-[#e2e8f0] dark:bg-white/5 w-2/3 rounded" />
            </div>
            <div className="w-12 h-12 bg-[#f2f4f6] dark:bg-[#041329] rounded-xl flex-shrink-0" />
        </div>
    );
}

export default function TrackDetailClient() {
    const params = useParams();
    const router = useRouter();
    const trackId = params.trackId as string;

    const [track, setTrack] = useState<Track | null>(null);
    const [lessons, setLessons] = useState<Lesson[]>([]);
    const [modules, setModules] = useState<TrackModule[]>([]);
    const [attachments, setAttachments] = useState<TrackAttachment[]>([]);
    const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string>('');

    useEffect(() => {
        if (trackId) loadTrackAndLessons();
    }, [trackId]);

    // Refresh completion state when user returns to this tab (e.g. after finishing a lesson)
    useEffect(() => {
        const handleVisibility = () => {
            if (document.visibilityState === 'visible' && trackId) {
                testAttemptApi.getCompletedInTrack(trackId)
                    .then((r) => setCompletedIds(new Set(r.completed_lesson_ids)))
                    .catch(() => {});
            }
        };
        document.addEventListener('visibilitychange', handleVisibility);
        return () => document.removeEventListener('visibilitychange', handleVisibility);
    }, [trackId]);

    const loadTrackAndLessons = async () => {
        try {
            setLoading(true);
            setError('');
            const [trackData, lessonsData, modulesData, completionData, attachmentsData] = await Promise.all([
                trackApi.getById(trackId),
                lessonApi.getByTrack(trackId),
                trackModuleApi.getByTrack(trackId).catch(() => [] as TrackModule[]),
                testAttemptApi.getCompletedInTrack(trackId).catch(() => ({ completed_lesson_ids: [] })),
                trackAttachmentApi.getByTrack(trackId).catch(() => []),
            ]);
            setTrack(trackData);
            setLessons(lessonsData.filter(l => !l.deleted_at).sort((a, b) => a.position - b.position));
            setModules(modulesData.filter(m => !m.deleted_at).sort((a, b) => a.position - b.position));
            setCompletedIds(new Set(completionData.completed_lesson_ids));
            setAttachments(attachmentsData);
        } catch (err: any) {
            setError(err.message || 'Erro de contingência no registro da trilha');
        } finally {
            setLoading(false);
        }
    };

    const formatDuration = (seconds: number): string => {
        const m = Math.floor(seconds / 60);
        if (m < 60) return `${m} MIN`;
        const h = Math.floor(m / 60);
        const rem = m % 60;
        return rem > 0 ? `${h}H ${rem}MIN` : `${h}H`;
    };

    const formatFileSize = (bytes: number): string => {
        if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    };

    const openAttachment = async (attachmentId: string) => {
        try {
            const { url } = await trackAttachmentApi.getDownloadUrl(trackId, attachmentId);
            window.open(url, '_blank', 'noopener,noreferrer');
        } catch (err: any) {
            setError(err.message || 'Erro ao abrir o documento');
        }
    };

    // Aulas sem módulo ficam em "Geral", no topo; depois cada módulo na ordem
    // definida pelo gestor. A numeração segue contínua ao longo da trilha.
    const lessonGroups: { module: TrackModule | null; lessons: Lesson[] }[] = [
        { module: null, lessons: lessons.filter(l => !l.module_id) },
        ...modules.map(module => ({
            module,
            lessons: lessons.filter(l => l.module_id === module.id),
        })),
    ].filter(group => group.lessons.length > 0);

    const lessonNumber = new Map<string, number>();
    lessonGroups.forEach(group =>
        group.lessons.forEach(lesson => lessonNumber.set(lesson.id, lessonNumber.size + 1))
    );

    return (
        <DashboardLayout>
            <div className="max-w-5xl mx-auto space-y-12 pb-24">

                {/* Tactical Navigation */}
                <motion.button
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    onClick={() => router.back()}
                    className="group flex items-center gap-4 text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest hover:text-[#041329] dark:hover:text-white transition-all"
                >
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#0d1c32] shadow-[0_10px_20px_-10px_rgba(4,19,41,0.06)] border border-transparent dark:border-white/5 flex items-center justify-center group-hover:border-[#00dce5]/30 transition-all">
                        <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" />
                    </div>
                    Voltar ao Hub Clínico
                </motion.button>

                {error && (
                    <motion.div
                        initial={{ opacity: 0, y: -10 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 p-6 rounded-[2rem] flex items-center gap-6 shadow-sm"
                    >
                        <div className="w-12 h-12 bg-white dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-sm">
                            <AlertCircle size={24} className="text-[#ba1a1a]" />
                        </div>
                        <span className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-wider">{error}</span>
                    </motion.div>
                )}

                {loading ? (
                    <div className="space-y-12 mt-8">
                        <div className="space-y-6">
                            <div className="h-16 bg-[#e2e8f0] dark:bg-white/5 w-1/2 rounded-2xl animate-pulse" />
                            <div className="h-4 bg-[#e2e8f0] dark:bg-white/5 w-3/4 rounded-xl animate-pulse" />
                        </div>
                        <div className="grid grid-cols-1 gap-4">
                            {[1, 2, 3, 4].map(i => <SkeletonLesson key={i} />)}
                        </div>
                    </div>
                ) : track ? (
                    <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="space-y-12"
                    >
                        {/* Track Intellectual Header */}
                        <div className="relative bg-white dark:bg-[#0d1c32] rounded-[2rem] sm:rounded-[3rem] p-6 sm:p-10 md:p-16 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 overflow-hidden">
                            <div className="absolute top-0 right-0 w-[400px] h-[400px] bg-gradient-to-bl from-[#00dce5]/10 to-transparent dark:from-[#00dce5]/5 rounded-bl-full pointer-events-none" />

                            <div className="space-y-6 relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-10">
                                <div className="max-w-3xl space-y-6">
                                    <div className="flex items-center gap-3">
                                        <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
                                        <span className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Protocolo Vigente</span>
                                    </div>
                                    <h1 className="text-3xl sm:text-5xl md:text-7xl font-black text-[#041329] dark:text-white tracking-tighter leading-[0.95] break-words hyphens-auto">
                                        {track.title}
                                    </h1>
                                    {track.description && (
                                        <p className="text-[#44474d] dark:text-slate-300 text-lg font-medium leading-relaxed max-w-2xl">
                                            {track.description}
                                        </p>
                                    )}
                                </div>

                                <div className="bg-[#f7f9fb] dark:bg-[#041329] rounded-[2rem] border border-transparent dark:border-white/5 py-6 px-6 sm:py-8 sm:px-10 text-center shadow-inner sm:min-w-[200px] space-y-3">
                                    <div className="text-5xl font-black text-[#00dce5] tracking-tighter leading-none">
                                        {completedIds.size}<span className="text-2xl text-[#76849f]">/{lessons.length}</span>
                                    </div>
                                    <div className="text-[11px] font-black text-[#76849f] dark:text-slate-500 uppercase tracking-widest">Unidades<br />Concluídas</div>
                                    {lessons.length > 0 && (
                                        <div className="w-full h-1.5 bg-white/20 dark:bg-white/10 rounded-full overflow-hidden mt-1">
                                            <div
                                                className="h-full bg-[#00dce5] rounded-full transition-all duration-700"
                                                style={{ width: `${(completedIds.size / lessons.length) * 100}%` }}
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Lessons Execution Grid */}
                        <div className="space-y-6 pt-4">
                            <div className="flex items-center justify-between border-b border-[#f2f4f6] dark:border-white/5 pb-6">
                                <h2 className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-[0.2em] ml-2">Plano de Execução</h2>
                                <span className="bg-[#E9C349]/10 text-[#E9C349] px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-widest">Acesso Restrito</span>
                            </div>

                            {lessons.length === 0 ? (
                                <div className="bg-white dark:bg-[#0d1c32] rounded-[3rem] border border-transparent dark:border-white/5 p-24 text-center shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none">
                                    <div className="w-20 h-20 bg-[#f7f9fb] dark:bg-[#041329] rounded-[2rem] flex items-center justify-center mx-auto mb-8 shadow-inner">
                                        <Lock size={32} strokeWidth={2} className="text-[#76849f] dark:text-slate-500" />
                                    </div>
                                    <h3 className="text-xl font-black text-[#041329] dark:text-white tracking-tighter mb-2">Content Deployment Pending</h3>
                                    <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400">Novas unidades clínicas serão operacionalizadas em breve nesta trilha.</p>
                                </div>
                            ) : (
                                <div className="space-y-10">
                                  {lessonGroups.map(({ module, lessons: groupLessons }) => (
                                    <div key={module?.id || 'ungrouped'} className="space-y-4">
                                        {module && (
                                            <div className="flex items-baseline gap-4 ml-2">
                                                <h3 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-[0.25em]">
                                                    {module.title}
                                                </h3>
                                                <span className="text-[10px] font-black text-[#76849f] dark:text-slate-500 uppercase tracking-widest">
                                                    {groupLessons.length} {groupLessons.length === 1 ? 'aula' : 'aulas'}
                                                </span>
                                            </div>
                                        )}
                                        {module?.description && (
                                            <p className="text-sm font-medium text-[#76849f] dark:text-slate-400 ml-2 -mt-2">
                                                {module.description}
                                            </p>
                                        )}
                                        <div className="grid grid-cols-1 gap-4">
                                    {groupLessons.map((lesson, index) => (
                                        <motion.div
                                            initial={{ opacity: 0, scale: 0.98 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            transition={{ duration: 0.4, delay: index * 0.05 }}
                                            key={lesson.id}
                                        >
                                            <Link
                                                href={`/lessons/${lesson.id}`}
                                                className={`group bg-white dark:bg-[#0d1c32] rounded-[2rem] p-6 lg:p-8 flex flex-col md:flex-row md:items-center gap-6 lg:gap-10 border shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] transition-all duration-300 relative overflow-hidden ${
                                                    completedIds.has(lesson.id)
                                                        ? 'border-[#22c55e]/30 dark:border-[#22c55e]/20'
                                                        : 'border-transparent dark:border-white/5 hover:border-slate-200 dark:hover:border-[#00dce5]/30'
                                                }`}
                                            >
                                                {/* Left Accent Bar */}
                                                <div className={`absolute top-0 left-0 w-2 h-full transition-opacity ${
                                                    completedIds.has(lesson.id)
                                                        ? 'bg-[#22c55e] opacity-100'
                                                        : 'bg-[#00dce5] opacity-0 group-hover:opacity-100'
                                                }`} />

                                                <div className={`flex-shrink-0 w-16 h-16 rounded-2xl flex items-center justify-center relative overflow-hidden shadow-sm ${
                                                    completedIds.has(lesson.id)
                                                        ? 'bg-[#22c55e]/10'
                                                        : 'bg-[#f7f9fb] dark:bg-[#041329]'
                                                }`}>
                                                    {completedIds.has(lesson.id) ? (
                                                        <CheckCircle2 size={28} className="text-[#22c55e]" strokeWidth={2} />
                                                    ) : (
                                                        <span className="text-2xl font-black text-[#041329]/20 dark:text-white/20 group-hover:text-[#00dce5] transition-colors relative z-10">
                                                            {(lessonNumber.get(lesson.id) || index + 1).toString().padStart(2, '0')}
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="flex-1 space-y-2">
                                                    <div className="flex items-center gap-4 mb-1">
                                                        <span className="text-[10px] font-black text-[#E9C349] uppercase tracking-[0.2em] bg-[#E9C349]/10 px-2 py-0.5 rounded-md">Aula Clínica</span>
                                                        {completedIds.has(lesson.id) && (
                                                            <span className="text-[10px] font-black text-[#22c55e] uppercase tracking-[0.2em] bg-[#22c55e]/10 px-2 py-0.5 rounded-md">Concluído</span>
                                                        )}
                                                    </div>
                                                    <h3 className="text-2xl font-black text-[#041329] dark:text-white tracking-tighter group-hover:text-[#00dce5] transition-colors pr-4">
                                                        {lesson.title}
                                                    </h3>
                                                    {lesson.description && (
                                                        <p className="text-sm font-medium text-[#76849f] dark:text-slate-400 leading-relaxed line-clamp-2 pr-8">
                                                            {lesson.description}
                                                        </p>
                                                    )}

                                                    <div className="flex flex-wrap items-center gap-6 pt-4">
                                                        <div className="flex items-center gap-2 text-xs font-bold text-[#041329] dark:text-white uppercase tracking-widest bg-[#f7f9fb] dark:bg-[#041329] px-3 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-white/5">
                                                            <Clock size={14} className="text-[#00dce5]" />
                                                            {formatDuration(lesson.duration_seconds)}
                                                        </div>
                                                        <div className="flex items-center gap-2 text-xs font-bold text-[#041329] dark:text-white uppercase tracking-widest bg-[#f7f9fb] dark:bg-[#041329] px-3 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-white/5">
                                                            <Play size={14} className="text-[#ba1a1a]" />
                                                            <span className="mt-0.5">Vídeo Ops</span>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="flex-shrink-0 flex items-center justify-center w-14 h-14 rounded-2xl bg-[#f7f9fb] dark:bg-[#041329] text-[#76849f] dark:text-slate-500 group-hover:bg-[#00dce5] group-hover:text-white transition-colors shadow-sm ml-auto md:ml-0 self-end md:self-center">
                                                    <ChevronRight size={24} strokeWidth={2.5} />
                                                </div>
                                            </Link>
                                        </motion.div>
                                    ))}
                                        </div>
                                    </div>
                                  ))}
                                </div>
                            )}
                        </div>

                        {/* Support Documents */}
                        {attachments.length > 0 && (
                            <div className="space-y-6 pt-4">
                                <div className="flex items-center justify-between border-b border-[#f2f4f6] dark:border-white/5 pb-6">
                                    <h2 className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-[0.2em] ml-2">Documentos de Apoio</h2>
                                    <span className="bg-[#00dce5]/10 text-[#00dce5] px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-widest">Somente Leitura</span>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {attachments.map((attachment) => (
                                        <button
                                            key={attachment.id}
                                            type="button"
                                            onClick={() => openAttachment(attachment.id)}
                                            className="group bg-white dark:bg-[#0d1c32] rounded-[2rem] p-6 flex items-center gap-5 border border-transparent dark:border-white/5 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] hover:border-slate-200 dark:hover:border-[#00dce5]/30 transition-all duration-300 text-left"
                                        >
                                            <div className="flex-shrink-0 w-14 h-14 rounded-2xl bg-[#f7f9fb] dark:bg-[#041329] flex items-center justify-center shadow-sm">
                                                <FileText size={24} className="text-[#00dce5]" strokeWidth={2} />
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <h3 className="text-base font-black text-[#041329] dark:text-white tracking-tight truncate group-hover:text-[#00dce5] transition-colors">
                                                    {attachment.file_name}
                                                </h3>
                                                <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest mt-1">
                                                    PDF · {formatFileSize(attachment.file_size_bytes)}
                                                </p>
                                            </div>
                                            <div className="flex-shrink-0 flex items-center justify-center w-11 h-11 rounded-2xl bg-[#f7f9fb] dark:bg-[#041329] text-[#76849f] dark:text-slate-500 group-hover:bg-[#00dce5] group-hover:text-white transition-colors shadow-sm">
                                                <Download size={18} strokeWidth={2.5} />
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </motion.div>
                ) : null}
            </div>
        </DashboardLayout>
    );
}
