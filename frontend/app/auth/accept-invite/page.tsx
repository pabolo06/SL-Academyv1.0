'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { motion } from 'framer-motion';
import { CheckCircle2, AlertCircle, Loader2, Lock, ShieldCheck } from 'lucide-react';

export default function AcceptInvitePage() {
    const router = useRouter();
    const [stage, setStage] = useState<'verifying' | 'form' | 'submitting' | 'success' | 'error'>('verifying');
    const [errorMsg, setErrorMsg] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirm, setConfirm] = useState('');

    useEffect(() => {
        if (!isSupabaseConfigured()) {
            setErrorMsg('Configuração de autenticação ausente');
            setStage('error');
            return;
        }

        // Supabase puts auth tokens in the URL hash after invite verification
        const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
        const params = new URLSearchParams(hash);
        const access_token = params.get('access_token');
        const refresh_token = params.get('refresh_token');
        const type = params.get('type');
        const hashError = params.get('error_description') || params.get('error');

        if (hashError) {
            setErrorMsg(decodeURIComponent(hashError.replace(/\+/g, ' ')));
            setStage('error');
            return;
        }

        if (!access_token || !refresh_token || (type !== 'invite' && type !== 'recovery' && type !== 'signup')) {
            setErrorMsg('Link inválido ou expirado. Solicite um novo convite ao gestor.');
            setStage('error');
            return;
        }

        supabase.auth.setSession({ access_token, refresh_token })
            .then(({ data, error }) => {
                if (error || !data.user) {
                    setErrorMsg(error?.message || 'Não foi possível validar o convite');
                    setStage('error');
                    return;
                }
                setEmail(data.user.email || '');
                setStage('form');
                // Clean hash from URL
                window.history.replaceState(null, '', window.location.pathname);
            })
            .catch((err) => {
                setErrorMsg(err?.message || 'Erro ao processar o convite');
                setStage('error');
            });
    }, []);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (password.length < 8) { setErrorMsg('A senha deve ter ao menos 8 caracteres'); return; }
        if (password !== confirm) { setErrorMsg('As senhas não coincidem'); return; }
        setErrorMsg('');
        setStage('submitting');
        try {
            const { error } = await supabase.auth.updateUser({ password });
            if (error) {
                setErrorMsg(error.message);
                setStage('form');
                return;
            }
            setStage('success');
            setTimeout(() => router.push('/dashboard'), 1500);
        } catch (err: any) {
            setErrorMsg(err?.message || 'Erro ao definir senha');
            setStage('form');
        }
    };

    return (
        <div className="min-h-screen bg-[#041329] flex items-center justify-center p-4">
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="w-full max-w-md bg-[#0d1c32] rounded-3xl border border-white/5 p-10 shadow-2xl"
            >
                <div className="flex items-center gap-4 mb-8">
                    <div className="w-14 h-14 rounded-2xl bg-[#00dce5]/10 flex items-center justify-center">
                        <ShieldCheck size={28} className="text-[#00dce5]" />
                    </div>
                    <div>
                        <p className="text-[10px] font-black text-[#00dce5] uppercase tracking-widest">SL Academy</p>
                        <h1 className="text-xl font-black text-white tracking-tighter">Aceitar Convite</h1>
                    </div>
                </div>

                {stage === 'verifying' && (
                    <div className="flex flex-col items-center gap-4 py-12">
                        <Loader2 size={36} className="text-[#00dce5] animate-spin" />
                        <p className="text-sm font-bold text-white/70 uppercase tracking-widest">Validando convite…</p>
                    </div>
                )}

                {stage === 'error' && (
                    <div className="space-y-6">
                        <div className="flex items-start gap-3 p-4 bg-[#ba1a1a]/10 border border-[#ba1a1a]/30 rounded-xl">
                            <AlertCircle size={20} className="text-[#ba1a1a] flex-shrink-0 mt-0.5" />
                            <p className="text-xs font-bold text-white/90 leading-relaxed">{errorMsg}</p>
                        </div>
                        <button
                            onClick={() => router.push('/login')}
                            className="w-full py-3 rounded-xl bg-white/5 text-white text-sm font-bold hover:bg-white/10 transition"
                        >
                            Ir para Login
                        </button>
                    </div>
                )}

                {(stage === 'form' || stage === 'submitting') && (
                    <form onSubmit={handleSubmit} className="space-y-5">
                        <div>
                            <label className="block text-[10px] font-black text-white/50 uppercase tracking-widest mb-2">
                                Conta
                            </label>
                            <div className="px-4 py-3 rounded-xl bg-[#041329] border border-white/5 text-sm font-bold text-white/90 truncate">
                                {email}
                            </div>
                        </div>

                        <div>
                            <label className="block text-[10px] font-black text-white/50 uppercase tracking-widest mb-2">
                                Nova Senha
                            </label>
                            <div className="relative">
                                <Lock size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" />
                                <input
                                    type="password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    minLength={8}
                                    required
                                    placeholder="Mínimo 8 caracteres"
                                    className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#041329] border border-white/10 text-sm font-bold text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-[#00dce5]"
                                    autoFocus
                                />
                            </div>
                        </div>

                        <div>
                            <label className="block text-[10px] font-black text-white/50 uppercase tracking-widest mb-2">
                                Confirme a Senha
                            </label>
                            <div className="relative">
                                <Lock size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" />
                                <input
                                    type="password"
                                    value={confirm}
                                    onChange={(e) => setConfirm(e.target.value)}
                                    minLength={8}
                                    required
                                    placeholder="Repita a senha"
                                    className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#041329] border border-white/10 text-sm font-bold text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-[#00dce5]"
                                />
                            </div>
                        </div>

                        {errorMsg && (
                            <div className="flex items-center gap-2 p-3 bg-[#ba1a1a]/10 border border-[#ba1a1a]/30 rounded-xl">
                                <AlertCircle size={14} className="text-[#ba1a1a] flex-shrink-0" />
                                <p className="text-xs font-bold text-white/90">{errorMsg}</p>
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={stage === 'submitting'}
                            className="w-full py-3 rounded-xl bg-[#00dce5] text-[#041329] text-sm font-black uppercase tracking-widest hover:bg-[#0cc2c9] transition disabled:opacity-60 flex items-center justify-center gap-2"
                        >
                            {stage === 'submitting' ? <Loader2 size={16} className="animate-spin" /> : null}
                            {stage === 'submitting' ? 'Salvando…' : 'Definir Senha e Entrar'}
                        </button>
                    </form>
                )}

                {stage === 'success' && (
                    <div className="flex flex-col items-center gap-4 py-12">
                        <CheckCircle2 size={48} className="text-emerald-400" />
                        <p className="text-sm font-bold text-white uppercase tracking-widest">Senha definida</p>
                        <p className="text-xs text-white/50">Redirecionando para o painel…</p>
                    </div>
                )}
            </motion.div>
        </div>
    );
}
