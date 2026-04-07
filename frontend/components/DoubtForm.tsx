'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { doubtApi, uploadApi } from '@/lib/api';
import { DoubtCreate } from '@/types';
import { ImagePlus, X, Send, AlertCircle, Loader2 } from 'lucide-react';

interface DoubtFormProps {
  lessonId: string;
  onSuccess?: () => void;
}

export function DoubtForm({ lessonId, onSuccess }: DoubtFormProps) {
  const [text, setText] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);

  const validateText = (value: string) => {
    if (value.length > 0 && value.length < 10) {
      setTextError('Mínimo de 10 caracteres');
      return false;
    }
    if (value.length > 5000) {
      setTextError('Máximo de 5000 caracteres');
      return false;
    }
    setTextError(null);
    return true;
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setError('Imagem maior que 5MB'); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Use JPEG, PNG ou WebP');
      return;
    }
    setImageFile(file);
    setError(null);
    const reader = new FileReader();
    reader.onloadend = () => setImagePreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validateText(text) || text.trim().length < 10) {
      setTextError('Mínimo de 10 caracteres');
      return;
    }
    setIsSubmitting(true);
    try {
      let imageUrl: string | undefined;
      if (imageFile) {
        const res = await uploadApi.image(imageFile);
        imageUrl = res.url;
      }
      const payload: DoubtCreate = { lesson_id: lessonId, text, image_url: imageUrl };
      await doubtApi.create(payload);
      setText('');
      setImageFile(null);
      setImagePreview(null);
      setTextError(null);
      onSuccess?.();
    } catch (err: any) {
      setError(err.message || 'Erro ao enviar dúvida');
    } finally {
      setIsSubmitting(false);
    }
  };

  const charPct = Math.min(text.length / 5000, 1);
  const charColor = text.length > 4500 ? 'text-red-500' : text.length >= 10 ? 'text-[#00dce5]' : 'text-[#76849f]';

  return (
    <form onSubmit={handleSubmit} className="space-y-4">

      {/* Text area */}
      <div>
        <label className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-2">
          Descreva sua dúvida *
        </label>
        <div className="relative">
          <textarea
            value={text}
            onChange={e => { setText(e.target.value); validateText(e.target.value); }}
            rows={5}
            placeholder="Descreva sua dúvida com detalhes (mínimo 10 caracteres)…"
            disabled={isSubmitting}
            className={`w-full px-4 py-3.5 rounded-xl border text-sm text-[#041329] dark:text-white placeholder-[#76849f] bg-[#f7f9fb] dark:bg-[#041329] focus:outline-none focus:ring-2 focus:ring-[#00dce5] transition-all resize-none pb-8 ${
              textError ? 'border-red-400 dark:border-red-600' : 'border-gray-200 dark:border-[#1a3a4f]'
            }`}
          />
          <div className="absolute bottom-3 right-3 flex items-center gap-2">
            <span className={`text-[10px] font-bold ${charColor}`}>{text.length} / 5000</span>
          </div>
        </div>
        {textError && (
          <p className="text-xs text-red-500 mt-1 flex items-center gap-1">
            <AlertCircle size={12} /> {textError}
          </p>
        )}
      </div>

      {/* Image upload */}
      <div>
        <label className="block text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-wide mb-2">
          Imagem (opcional)
        </label>

        {imagePreview ? (
          <div className="relative inline-block">
            <img
              src={imagePreview}
              alt="Preview"
              className="max-h-48 rounded-xl border border-gray-200 dark:border-[#1a3a4f] object-cover"
            />
            <button
              type="button"
              onClick={() => { setImageFile(null); setImagePreview(null); }}
              className="absolute top-2 right-2 w-6 h-6 bg-red-500 text-white rounded-full flex items-center justify-center hover:bg-red-600 transition-colors"
            >
              <X size={12} />
            </button>
          </div>
        ) : (
          <label className="inline-flex items-center gap-2 px-4 py-2.5 border border-dashed border-gray-300 dark:border-[#1a3a4f] rounded-xl text-sm text-[#76849f] dark:text-[#b9c7e4] cursor-pointer hover:border-[#00dce5] hover:text-[#00dce5] transition-colors">
            <ImagePlus size={16} />
            Adicionar imagem
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleImageChange}
              className="hidden"
              disabled={isSubmitting}
            />
          </label>
        )}
        <p className="text-[10px] text-[#76849f] mt-1.5">JPEG, PNG ou WebP • máx. 5MB</p>
      </div>

      {/* Error */}
      {error && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-2 px-4 py-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl"
        >
          <AlertCircle size={14} className="text-red-500 flex-shrink-0" />
          <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
        </motion.div>
      )}

      {/* Submit */}
      <button
        type="submit"
        disabled={isSubmitting || text.trim().length < 10 || !!textError}
        className="w-full inline-flex items-center justify-center gap-2 py-3.5 rounded-xl bg-[#00dce5] text-[#041329] text-sm font-bold hover:bg-[#00c4cc] disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-[0_8px_20px_-6px_rgba(0,220,229,0.3)]"
      >
        {isSubmitting ? (
          <><Loader2 size={16} className="animate-spin" /> Enviando…</>
        ) : (
          <><Send size={16} /> Enviar Dúvida</>
        )}
      </button>
    </form>
  );
}
