'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { DashboardLayout } from '@/components/DashboardLayout';
import { VideoPlayer } from '@/components/VideoPlayer';
import { TestForm } from '@/components/TestForm';
import { DoubtForm } from '@/components/DoubtForm';
import { DoubtCard } from '@/components/DoubtCard';
import { lessonApi, questionApi, testAttemptApi, doubtApi, feedbackApi } from '@/lib/api';
import { LessonDetail, Question, TestAttemptAnswer, Doubt, Lesson } from '@/types';
import { useRouter } from 'next/navigation';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { ArrowLeft, Clock, ChevronRight, CheckCircle2, AlertCircle, HelpCircle, MessageSquare, Trophy, Star } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { mutate as mutateGlobal } from 'swr';

type WorkflowStep = 'pre-test' | 'video' | 'post-test' | 'completed';

const POST_TEST_PASS_THRESHOLD = 70;

function revalidateDoctorHomeNextLesson(): void {
    void Promise.resolve(
        mutateGlobal(
            (key) => Array.isArray(key) && key[0] === 'doctor-home' && key[2] === 'next-lesson',
            undefined,
            { revalidate: true }
        )
    ).catch(() => undefined);
}

function SkeletonLesson() {
    return (
        <div className="space-y-8 mt-10">
            <div className="h-16 bg-white dark:bg-[#0d1c32] rounded-3xl w-1/2 shadow-sm animate-pulse border border-transparent dark:border-white/5" />
            <div className="aspect-video bg-white dark:bg-[#0d1c32] rounded-3xl shadow-sm animate-pulse border border-transparent dark:border-white/5" />
        </div>
    );
}

const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
};

export default function LessonDetailClient() {
    const params = useParams();
    const router = useRouter();
    const lessonId = params.lessonId as string;

    const [lesson, setLesson] = useState<LessonDetail | null>(null);
    const [trackLessons, setTrackLessons] = useState<Lesson[]>([]);
    const [preTestQuestions, setPreTestQuestions] = useState<Question[]>([]);
    const [postTestQuestions, setPostTestQuestions] = useState<Question[]>([]);
    const [currentStep, setCurrentStep] = useState<WorkflowStep>('pre-test');
    const [preTestScore, setPreTestScore] = useState<number | null>(null);
    const [postTestScore, setPostTestScore] = useState<number | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string>('');
    const [doubts, setDoubts] = useState<Doubt[]>([]);
    const [showDoubtForm, setShowDoubtForm] = useState(false);
    const [showFeedback, setShowFeedback] = useState(false);
    const [feedbackRating, setFeedbackRating] = useState(0);
    const [feedbackComment, setFeedbackComment] = useState('');
    const [feedbackHover, setFeedbackHover] = useState(0);
    const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
    const [completionSubmitting, setCompletionSubmitting] = useState(false);
    const [postTestError, setPostTestError] = useState('');
    const completionInFlight = useRef(false);

    useEffect(() => {
        if (!lessonId) return;
        const load = async () => {
            if (isSupabaseConfigured()) {
                await supabase.auth.getSession();
            }
            await loadLessonData();
            await loadDoubts();
        };
        load();
    }, [lessonId]);

    const loadLessonData = async (retryCount = 0) => {
        try {
            setLoading(true);
            setError('');
            const [lessonData, preQuestions, postQuestions] = await Promise.all([
                lessonApi.getById(lessonId),
                questionApi.getByLesson(lessonId, 'pre'),
                questionApi.getByLesson(lessonId, 'post'),
            ]);
            setLesson(lessonData);
            setPreTestQuestions(preQuestions);
            setPostTestQuestions(postQuestions);
            if (lessonData.track_id) {
                const lessons = await lessonApi.getByTrack(lessonData.track_id);
                setTrackLessons(lessons.filter(l => !l.deleted_at).sort((a, b) => a.position - b.position));
            }
            if (preQuestions.length === 0) setCurrentStep('video');
            setLoading(false);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : '';
            if (retryCount === 0 && message === 'Failed to fetch') {
                setTimeout(() => loadLessonData(1), 2000);
            } else {
                setError(message || 'Falha crítica na inicialização da aula');
                setLoading(false);
            }
        }
    };

    const loadDoubts = async () => {
        try {
            const data = await doubtApi.getAll(undefined, lessonId);
            setDoubts(data);
        } catch { }
    };

    const advanceLesson = () => {
        if (nextLesson) router.push(`./${nextLesson.id}`);
        else router.push('/tracks');
    };

    const handleSubmitFeedback = async () => {
        if (feedbackRating === 0) return;
        setFeedbackSubmitting(true);
        try {
            await feedbackApi.submit(lessonId, feedbackRating, feedbackComment || undefined);
        } catch { /* non-blocking — feedback failure must not block navigation */ } finally {
            setFeedbackSubmitting(false);
            advanceLesson();
        }
    };

    const handlePreTestSubmit = async (answers: TestAttemptAnswer[]) => {
        const result = await testAttemptApi.submit({ lesson_id: lessonId, type: 'pre', answers });
        setPreTestScore(result.score);
        setCurrentStep('video');
    };

    const handleVideoComplete = async () => {
        if (postTestQuestions.length > 0) {
            setCurrentStep('post-test');
            return;
        }

        if (completionInFlight.current) return;
        completionInFlight.current = true;
        setCompletionSubmitting(true);
        setError('');
        try {
            await lessonApi.complete(lessonId, { completionMethod: 'lesson_marker' });
            revalidateDoctorHomeNextLesson();
            setCurrentStep('completed');
        } catch {
            setError('Não foi possível registrar a conclusão desta aula. Tente novamente.');
        } finally {
            completionInFlight.current = false;
            setCompletionSubmitting(false);
        }
    };

    const handlePostTestSubmit = async (answers: TestAttemptAnswer[]) => {
        setPostTestError('');
        const result = await testAttemptApi.submit({ lesson_id: lessonId, type: 'post', answers });
        setPostTestScore(result.score);
        if (result.score < POST_TEST_PASS_THRESHOLD) {
            setPostTestError(
                `Você precisa atingir ${POST_TEST_PASS_THRESHOLD}% para concluir. Revise a aula e tente novamente.`
            );
            setCurrentStep('post-test');
            return;
        }

        try {
            await lessonApi.complete(lessonId, {
                completionMethod: 'post_test',
                testAttemptId: result.id,
            });
            revalidateDoctorHomeNextLesson();
            setCurrentStep('completed');
        } catch {
            setPostTestError('Não foi possível confirmar a conclusão. Tente novamente.');
        }
    };

    const currentLessonIndex = trackLessons.findIndex(l => l.id === lessonId);
    const prevLesson = currentLessonIndex > 0 ? trackLessons[currentLessonIndex - 1] : null;
    const nextLesson = currentLessonIndex < trackLessons.length - 1 ? trackLessons[currentLessonIndex + 1] : null;
    const improvement = preTestScore !== null && postTestScore !== null ? postTestScore - preTestScore : null;

    return (
        <DashboardLayout>
            <div className="max-w-7xl mx-auto pb-24">
                {error && (
                    <motion.div
                        initial={{ opacity: 0, y: -10 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 p-6 rounded-[2rem] flex items-center gap-6 shadow-sm mb-10"
                    >
                        <div className="w-12 h-12 bg-white dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-sm">
                            <AlertCircle size={24} className="text-[#ba1a1a]" />
                        </div>
                        <div className="flex-1">
                            <span className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-wider block">{error}</span>
                            <button onClick={() => loadLessonData()} className="mt-2 text-[#ba1a1a] hover:text-[#041329] dark:hover:text-white uppercase text-[10px] font-black tracking-widest underline transition-colors">Tentar Novamente</button>
                        </div>
                    </motion.div>
                )}

                {loading ? (
                    <SkeletonLesson />
                ) : lesson ? (
                    <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="space-y-12"
                    >
                        {/* Header: Tactical Breadcrumb */}
                        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-10">
                            <div className="space-y-6 max-w-3xl">
                                <button
                                    onClick={() => router.back()}
                                    className="group flex items-center gap-4 text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest hover:text-[#041329] dark:hover:text-white transition-all"
                                >
                                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#0d1c32] shadow-[0_10px_20px_-10px_rgba(4,19,41,0.06)] border border-transparent dark:border-white/5 flex items-center justify-center group-hover:border-[#00dce5]/30 transition-all">
                                        <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" />
                                    </div>
                                    Operação Principal
                                </button>
                                <h1 className="text-3xl sm:text-5xl md:text-7xl font-black text-[#041329] dark:text-white tracking-tighter leading-[0.95] break-words hyphens-auto">
                                    {lesson.title}
                                </h1>
                                {lesson.description && (
                                    <p className="text-[#44474d] dark:text-slate-300 text-lg font-medium leading-relaxed">
                                        {lesson.description}
                                    </p>
                                )}
                            </div>

                            {/* Sequential Status */}
                            <div className="bg-white dark:bg-[#0d1c32] rounded-3xl p-3 shadow-[0_10px_30px_-10px_rgba(4,19,41,0.06)] dark:shadow-none border border-transparent dark:border-white/5 flex items-center overflow-x-auto hide-scrollbar w-full lg:w-auto">
                                {[
                                    { key: 'pre-test', label: 'Avaliação Inicial', show: preTestQuestions.length > 0 },
                                    { key: 'video', label: 'Unidade Clínica', show: true },
                                    { key: 'post-test', label: 'Verificação Final', show: postTestQuestions.length > 0 },
                                    { key: 'completed', label: 'Concluído', show: true },
                                ].filter(s => s.show).map((step, idx, arr) => {
                                    const steps = arr.map(s => s.key);
                                    const stepIdx = steps.indexOf(step.key);
                                    const currentIdx = steps.indexOf(currentStep);
                                    const isDone = stepIdx < currentIdx;
                                    const isCurrent = step.key === currentStep;

                                    return (
                                        <div key={step.key} className="flex items-center">
                                            <div className={`px-5 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all whitespace-nowrap ${isCurrent ? 'bg-[#00dce5] text-[#041329] shadow-md' :
                                                    isDone ? 'bg-[#00dce5]/10 text-[#00dce5]' :
                                                        'bg-transparent text-[#76849f] dark:text-slate-500'
                                                }`}>
                                                {step.label}
                                            </div>
                                            {idx < arr.length - 1 && (
                                                <div className="w-6 flex items-center justify-center">
                                                    <ChevronRight size={14} className="text-[#e2e8f0] dark:text-white/10" />
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-4 gap-10">
                            {/* Main Context Area */}
                            <div className="lg:col-span-3 space-y-10">

                                <AnimatePresence mode="wait">
                                    {/* PRE-TEST TACTICAL */}
                                    {currentStep === 'pre-test' && (
                                        <motion.div
                                            key="pre"
                                            initial={{ opacity: 0, scale: 0.98 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.98 }}
                                            className="bg-white dark:bg-[#0d1c32] rounded-[2rem] sm:rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 p-6 sm:p-12 lg:p-16 space-y-10"
                                        >
                                            <div className="flex items-center gap-5 border-b border-[#f2f4f6] dark:border-white/5 pb-8">
                                                <div className="w-14 h-14 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-inner">
                                                    <HelpCircle size={24} strokeWidth={2.5} className="text-[#E9C349]" />
                                                </div>
                                                <h2 className="text-xl font-black text-[#041329] dark:text-white tracking-tighter">Protocolo de Pré-Avaliação</h2>
                                            </div>
                                            <TestForm questions={preTestQuestions} onSubmit={handlePreTestSubmit} testType="pre" />
                                        </motion.div>
                                    )}

                                    {/* CINEMATIC VIDEO */}
                                    {currentStep === 'video' && (
                                        <motion.div
                                            key="vid"
                                            initial={{ opacity: 0, scale: 0.98 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.98 }}
                                            className="space-y-6"
                                        >
                                            <div className="bg-[#041329] dark:bg-black rounded-[3rem] shadow-[0_30px_60px_-15px_rgba(4,19,41,0.3)] dark:shadow-2xl border border-[#041329] dark:border-white/5 overflow-hidden relative group">
                                                <VideoPlayer
                                                    lessonId={lessonId}
                                                    videoUrl={lesson.video_url}
                                                    onComplete={handleVideoComplete}
                                                />
                                                <div className="absolute top-6 right-6 pointer-events-none">
                                                    <div className="flex items-center gap-3 bg-black/40 backdrop-blur-md px-4 py-2 rounded-full border border-white/10">
                                                        <div className="w-2 h-2 rounded-full bg-[#E9C349] animate-pulse shadow-[0_0_8px_#E9C349]" />
                                                        <span className="text-[10px] font-black text-white uppercase tracking-widest pt-0.5">Oslo Live Stream</span>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Unit Meta */}
                                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-4 gap-4">
                                                <div className="flex flex-wrap items-center gap-4">
                                                    <div className="flex items-center gap-3 bg-white dark:bg-[#0d1c32] rounded-xl px-4 py-2 shadow-sm border border-transparent dark:border-white/5 text-[11px] font-bold text-[#041329] dark:text-white uppercase tracking-widest">
                                                        <Clock size={16} className="text-[#00dce5]" />
                                                        Duração: {formatDuration(lesson.duration_seconds)}
                                                    </div>
                                                    {preTestScore !== null && (
                                                        <div className="flex items-center gap-3 bg-white dark:bg-[#0d1c32] rounded-xl px-4 py-2 shadow-sm border border-transparent dark:border-white/5 text-[11px] font-bold text-[#041329] dark:text-white uppercase tracking-widest">
                                                            <CheckCircle2 size={16} className="text-[#E9C349]" />
                                                            Baseline: {preTestScore.toFixed(0)}%
                                                        </div>
                                                    )}
                                                </div>

                                                <button
                                                    onClick={handleVideoComplete}
                                                    disabled={completionSubmitting}
                                                    className="flex items-center gap-3 px-6 py-3 bg-[#00dce5] text-[#041329] rounded-xl text-[11px] font-black uppercase tracking-widest shadow-[0_8px_20px_-8px_rgba(0,220,229,0.5)] hover:bg-[#0cc2c9] hover:shadow-none transition-all active:scale-95 whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60"
                                                >
                                                    {completionSubmitting ? 'Registrando...' : nextLesson ? 'Próxima Aula' : 'Concluir Aula'}
                                                    <ChevronRight size={15} strokeWidth={2.5} />
                                                </button>
                                            </div>
                                        </motion.div>
                                    )}

                                    {/* POST-TEST TACTICAL */}
                                    {currentStep === 'post-test' && (
                                        <motion.div
                                            key="post"
                                            initial={{ opacity: 0, scale: 0.98 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.98 }}
                                            className="bg-white dark:bg-[#0d1c32] rounded-[2rem] sm:rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 p-6 sm:p-12 lg:p-16 space-y-10"
                                        >
                                            <div className="flex items-center gap-5 border-b border-[#f2f4f6] dark:border-white/5 pb-8">
                                                <div className="w-14 h-14 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-inner">
                                                    <Trophy size={24} strokeWidth={2.5} className="text-[#E9C349]" />
                                                </div>
                                                <h2 className="text-xl font-black text-[#041329] dark:text-white tracking-tighter">Verificação de Competência Final</h2>
                                            </div>
                                            {postTestError && (
                                                <div className="flex items-start gap-3 rounded-2xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 p-4 text-sm font-semibold text-[#ba1a1a] dark:bg-[#ba1a1a]/10 dark:text-red-200">
                                                    <AlertCircle size={18} className="mt-0.5 flex-shrink-0" />
                                                    <p>{postTestError}</p>
                                                </div>
                                            )}
                                            <TestForm questions={postTestQuestions} onSubmit={handlePostTestSubmit} testType="post" />
                                        </motion.div>
                                    )}

                                    {/* COMPLETION REPORT */}
                                    {currentStep === 'completed' && !showFeedback && (
                                        <motion.div
                                            key="comp"
                                            initial={{ opacity: 0, scale: 0.98 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            className="bg-white dark:bg-[#0d1c32] rounded-[2rem] sm:rounded-[3rem] shadow-[0_30px_60px_-15px_rgba(4,19,41,0.05)] dark:shadow-none border border-transparent dark:border-white/5 p-6 sm:p-12 lg:p-20 text-center space-y-12 relative overflow-hidden"
                                        >
                                            <div className="absolute top-0 right-0 w-[400px] h-[400px] bg-gradient-to-bl from-[#E9C349]/10 to-transparent dark:from-[#E9C349]/5 rounded-bl-full pointer-events-none" />

                                            <div className="space-y-6 relative z-10">
                                                <div className="w-24 h-24 bg-[#f7f9fb] dark:bg-[#041329] rounded-3xl flex items-center justify-center mx-auto mb-8 shadow-inner border border-white/50 dark:border-transparent">
                                                    <CheckCircle2 size={48} strokeWidth={2} className="text-[#E9C349]" />
                                                </div>
                                                <h2 className="text-4xl md:text-5xl font-black text-[#041329] dark:text-white tracking-tighter">Módulo Operacionalizado</h2>
                                                <p className="text-xs font-black text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest bg-[#f7f9fb] dark:bg-[#041329] inline-block px-4 py-2 rounded-full border border-[#e2e8f0] dark:border-white/5">Protocolo Concluído com Êxito</p>
                                            </div>

                                            {(preTestScore !== null || postTestScore !== null) ? (
                                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 relative z-10">
                                                    {[
                                                        { key: 'pre', label: 'Pré-Aula', value: preTestScore },
                                                        { key: 'aulas', label: 'Aulas', value: improvement, prefix: improvement !== null && improvement >= 0 ? '+' : '' },
                                                        { key: 'post', label: 'Pós-Aula', value: postTestScore },
                                                    ].map(({ key, label, value, prefix = '' }) => (
                                                        <div key={key} className="bg-[#f7f9fb] dark:bg-[#041329] rounded-[2rem] border border-[#e2e8f0] dark:border-white/5 p-8 flex flex-col items-center justify-center gap-3">
                                                            <span className={`text-5xl font-black tracking-tighter leading-none ${key === 'aulas' && improvement !== null
                                                                    ? improvement >= 0 ? 'text-[#00dce5]' : 'text-[#ba1a1a]'
                                                                    : 'text-[#041329] dark:text-white'
                                                                }`}>
                                                                {value !== null && value !== undefined ? `${prefix}${value.toFixed(0)}` : '--'}<span className="text-2xl text-[#76849f]">%</span>
                                                            </span>
                                                            <span className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">{label}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <div className="bg-[#f7f9fb] dark:bg-[#041329] rounded-[2rem] border border-[#e2e8f0] dark:border-white/5 p-8 flex items-center justify-center gap-4 relative z-10">
                                                    <CheckCircle2 size={28} strokeWidth={2} className="text-[#00dce5]" />
                                                    <span className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-widest">Aula Assistida Integralmente</span>
                                                </div>
                                            )}

                                            <div className="flex flex-col sm:flex-row gap-4 relative z-10 pt-4">
                                                <button
                                                    onClick={() => router.push('/tracks')}
                                                    className="flex-[2] py-5 bg-white dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/10 text-[#041329] dark:text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:bg-[#f7f9fb] dark:hover:bg-[#0a192f] transition-all shadow-sm"
                                                >
                                                    Portal de Trilhas
                                                </button>
                                                <button
                                                    onClick={() => setShowFeedback(true)}
                                                    className="flex-[3] py-5 bg-[#00dce5] text-[#041329] rounded-2xl text-xs font-black uppercase tracking-widest shadow-[0_10px_20px_-10px_rgba(0,220,229,0.4)] hover:shadow-none hover:bg-[#0cc2c9] transition-all flex items-center justify-center gap-4"
                                                >
                                                    Concluir Aula
                                                    <ChevronRight size={18} strokeWidth={2.5} />
                                                </button>
                                            </div>
                                        </motion.div>
                                    )}
                                    {/* FEEDBACK CARD */}
                                    {showFeedback && (
                                        <motion.div
                                            key="feedback"
                                            initial={{ opacity: 0, scale: 0.98 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            className="bg-white dark:bg-[#0d1c32] rounded-[2rem] sm:rounded-[3rem] shadow-[0_30px_60px_-15px_rgba(4,19,41,0.05)] dark:shadow-none border border-transparent dark:border-white/5 p-6 sm:p-12 lg:p-20 text-center space-y-10 relative overflow-hidden"
                                        >
                                            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-[#00dce5] to-[#E9C349]" />

                                            <div className="space-y-4">
                                                <div className="w-20 h-20 bg-[#f7f9fb] dark:bg-[#041329] rounded-3xl flex items-center justify-center mx-auto shadow-inner border border-[#e2e8f0] dark:border-white/5">
                                                    <Star size={36} strokeWidth={1.5} className="text-[#E9C349]" />
                                                </div>
                                                <h2 className="text-3xl md:text-4xl font-black text-[#041329] dark:text-white tracking-tighter">Avalie esta Aula</h2>
                                                <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Seu feedback melhora o conteúdo da plataforma</p>
                                            </div>

                                            {/* Star Selector */}
                                            <div className="flex items-center justify-center gap-3">
                                                {[1, 2, 3, 4, 5].map((star) => (
                                                    <button
                                                        key={star}
                                                        onClick={() => setFeedbackRating(star)}
                                                        onMouseEnter={() => setFeedbackHover(star)}
                                                        onMouseLeave={() => setFeedbackHover(0)}
                                                        className="transition-transform hover:scale-110 active:scale-95"
                                                    >
                                                        <Star
                                                            size={40}
                                                            strokeWidth={1.5}
                                                            className={`transition-colors ${(feedbackHover || feedbackRating) >= star
                                                                ? 'text-[#E9C349] fill-[#E9C349]'
                                                                : 'text-[#e2e8f0] dark:text-white/10'
                                                            }`}
                                                        />
                                                    </button>
                                                ))}
                                            </div>

                                            {/* Comment */}
                                            <div className="max-w-lg mx-auto">
                                                <textarea
                                                    value={feedbackComment}
                                                    onChange={(e) => setFeedbackComment(e.target.value)}
                                                    placeholder="Observações opcionais sobre o conteúdo..."
                                                    rows={3}
                                                    className="w-full bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 rounded-2xl px-6 py-4 text-sm text-[#041329] dark:text-white placeholder:text-[#76849f] dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-[#00dce5]/30 resize-none font-medium"
                                                />
                                            </div>

                                            {/* Actions */}
                                            <div className="flex flex-col sm:flex-row gap-4 max-w-lg mx-auto w-full">
                                                <button
                                                    onClick={advanceLesson}
                                                    className="flex-1 py-5 bg-white dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/10 text-[#76849f] dark:text-slate-400 rounded-2xl text-xs font-black uppercase tracking-widest hover:text-[#041329] dark:hover:text-white transition-all shadow-sm"
                                                >
                                                    Pular
                                                </button>
                                                <button
                                                    onClick={handleSubmitFeedback}
                                                    disabled={feedbackRating === 0 || feedbackSubmitting}
                                                    className="flex-[2] py-5 bg-[#E9C349] text-[#041329] rounded-2xl text-xs font-black uppercase tracking-widest shadow-[0_10px_20px_-10px_rgba(233,195,73,0.4)] hover:shadow-none hover:brightness-105 transition-all disabled:opacity-40 flex items-center justify-center gap-3"
                                                >
                                                    {feedbackSubmitting ? 'Enviando...' : 'Enviar Feedback'}
                                                    {!feedbackSubmitting && <Star size={14} className="fill-[#041329]" />}
                                                </button>
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>

                                {/* CLINICAL DOUBTS SECTION */}
                                <motion.div
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.2 }}
                                    className="bg-white dark:bg-[#0d1c32] rounded-[2rem] sm:rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 p-8 lg:p-12 space-y-8"
                                >
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 border-b border-[#f2f4f6] dark:border-white/5 pb-6">
                                        <div className="flex items-center gap-4">
                                            <div className="w-12 h-12 bg-[#f7f9fb] dark:bg-[#041329] rounded-xl flex items-center justify-center text-[#E9C349] shadow-inner">
                                                <MessageSquare size={20} strokeWidth={2.5} />
                                            </div>
                                            <div>
                                                <h2 className="text-lg font-black text-[#041329] dark:text-white tracking-tighter">Suporte Tático à Decisão</h2>
                                                <p className="text-[10px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest mt-1">Intercorrências Ativas</p>
                                            </div>
                                        </div>
                                        <button
                                            onClick={() => setShowDoubtForm(!showDoubtForm)}
                                            className={`px-8 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border ${showDoubtForm
                                                    ? 'bg-[#f7f9fb] dark:bg-[#041329] text-[#ba1a1a] border-[#ba1a1a]/20 hover:bg-[#ba1a1a]/10'
                                                    : 'bg-white dark:bg-[#0d1c32] text-[#041329] dark:text-white border-[#e2e8f0] dark:border-white/10 hover:border-[#00dce5]/50 shadow-sm'
                                                }`}
                                        >
                                            {showDoubtForm ? 'Cancelar Chamado' : 'Abrir Chamado'}
                                        </button>
                                    </div>

                                    <AnimatePresence>
                                        {showDoubtForm && (
                                            <motion.div
                                                initial={{ opacity: 0, height: 0 }}
                                                animate={{ opacity: 1, height: 'auto' }}
                                                exit={{ opacity: 0, height: 0 }}
                                                className="overflow-hidden"
                                            >
                                                <div className="bg-[#f7f9fb] dark:bg-[#041329] rounded-[2rem] border border-[#e2e8f0] dark:border-white/5 p-8">
                                                    <DoubtForm lessonId={lessonId} onSuccess={() => { setShowDoubtForm(false); loadDoubts(); }} />
                                                </div>
                                            </motion.div>
                                        )}
                                    </AnimatePresence>

                                    {doubts.length === 0 ? (
                                        <div className="py-16 text-center">
                                            <div className="w-16 h-16 bg-[#f7f9fb] dark:bg-[#041329] rounded-3xl border border-[#e2e8f0] dark:border-transparent flex items-center justify-center mx-auto mb-6 shadow-inner">
                                                <MessageSquare size={24} strokeWidth={2} className="text-[#76849f] dark:text-slate-500" />
                                            </div>
                                            <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Sem intercorrências registradas para esta unidade.</p>
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-1 gap-6">
                                            {doubts.map((doubt) => (
                                                <DoubtCard key={doubt.id} doubt={doubt} onUpdate={loadDoubts} />
                                            ))}
                                        </div>
                                    )}
                                </motion.div>
                            </div>

                            {/* Sidebar: Navigation & Ops Status */}
                            <div className="lg:col-span-1 space-y-6">
                                <motion.div
                                    initial={{ opacity: 0, x: 20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    className="bg-white dark:bg-[#0d1c32] rounded-[2rem] sm:rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 p-8 border-t-8 border-t-[#00dce5]"
                                >
                                    <h3 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-widest mb-8">Ordem de Missão</h3>

                                    <div className="space-y-3">
                                        {trackLessons.map((tl, idx) => {
                                            const isActive = tl.id === lessonId;
                                            return (
                                                <button
                                                    key={tl.id}
                                                    onClick={() => { if (tl.id !== lessonId) router.push(`./${tl.id}`); }}
                                                    className={`w-full flex items-center gap-4 text-left group p-3 rounded-2xl transition-all ${isActive
                                                            ? 'bg-[#f7f9fb] dark:bg-[#041329] shadow-inner'
                                                            : 'hover:bg-slate-50 dark:hover:bg-[#041329]/50'
                                                        }`}
                                                >
                                                    <div className={`w-10 h-10 flex-shrink-0 rounded-xl flex items-center justify-center font-black transition-all ${isActive
                                                            ? 'bg-[#00dce5] text-[#041329] shadow-sm'
                                                            : 'bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 text-[#76849f] dark:text-slate-400 group-hover:border-[#00dce5]/30'
                                                        }`}>
                                                        {(idx + 1).toString().padStart(2, '0')}
                                                    </div>
                                                    <span className={`text-xs font-bold leading-tight line-clamp-2 transition-colors ${isActive
                                                            ? 'text-[#041329] dark:text-white'
                                                            : 'text-[#76849f] dark:text-slate-400 group-hover:text-[#041329] dark:group-hover:text-white'
                                                        }`}>
                                                        {tl.title}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </motion.div>

                                {/* Sequential Actions */}
                                <motion.div
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.3 }}
                                    className="flex flex-col gap-3"
                                >
                                    <button
                                        onClick={() => prevLesson && router.push(`./${prevLesson.id}`)}
                                        disabled={!prevLesson}
                                        className="w-full py-5 bg-white dark:bg-[#0d1c32] rounded-2xl shadow-sm border border-transparent dark:border-white/5 text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest hover:text-[#041329] dark:hover:text-white disabled:opacity-30 disabled:hover:text-[#76849f] transition-all flex items-center justify-center gap-3"
                                    >
                                        <ArrowLeft size={16} />
                                        Missão Anterior
                                    </button>
                                    {nextLesson && (
                                        <button
                                            onClick={() => router.push(`./${nextLesson.id}`)}
                                            className="w-full py-5 bg-[#041329] dark:bg-white text-white dark:text-[#041329] rounded-2xl shadow-lg border border-transparent text-[10px] font-black uppercase tracking-widest hover:bg-[#00dce5] transition-colors flex items-center justify-center gap-3 group"
                                        >
                                            Próxima Unidade
                                            <ChevronRight size={16} className="group-hover:translate-x-1 transition-transform" />
                                        </button>
                                    )}
                                </motion.div>
                            </div>
                        </div>
                    </motion.div>
                ) : null}
            </div>
        </DashboardLayout>
    );
}
