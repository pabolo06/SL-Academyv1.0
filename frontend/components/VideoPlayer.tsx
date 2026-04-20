/**
 * SL Academy Platform - Video Player Component
 * Supports YouTube embeds and native HTML5 video.
 *
 * Features:
 * - YouTube: renders optimized iframe embed with extracted video ID
 * - Native: HTML5 video with progress tracking and localStorage persistence
 * - Telemetry: calls onComplete at 95% watch for native video
 */

'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

interface VideoPlayerProps {
  lessonId: string;
  videoUrl: string;
  onComplete?: () => void;
}

interface VideoProgress {
  lesson_id: string;
  progress: number;
  completed: boolean;
  last_position: number;
  updated_at: string;
}

function extractYouTubeId(url: string): string | null {
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }
  return null;
}

function isYouTubeUrl(url: string): boolean {
  return url.includes('youtube.com') || url.includes('youtu.be');
}

function YouTubePlayer({ videoUrl, lessonId, onComplete }: VideoPlayerProps) {
  const videoId = extractYouTubeId(videoUrl);

  if (!videoId) {
    return (
      <div className="aspect-video bg-[#041329] border border-white/5 flex items-center justify-center">
        <p className="text-[10px] font-black text-[#C41E3A] uppercase tracking-widest">
          URL do YouTube inválida
        </p>
      </div>
    );
  }

  const embedUrl = `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1`;

  return (
    <div className="aspect-video bg-black overflow-hidden">
      <iframe
        src={embedUrl}
        className="w-full h-full"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
        title="Vídeo da aula"
      />
    </div>
  );
}

function NativeVideoPlayer({ lessonId, videoUrl, onComplete }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string>('');
  const [hasCompleted, setHasCompleted] = useState(false);
  const completionFired = useRef(false);

  useEffect(() => {
    loadProgress();
    completionFired.current = false;
    setHasCompleted(false);
  }, [lessonId]);

  const loadProgress = () => {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem(`video_progress_${lessonId}`);
      if (saved) {
        const data: VideoProgress = JSON.parse(saved);
        if (data.last_position > 0 && !data.completed && videoRef.current) {
          videoRef.current.currentTime = data.last_position;
        }
        if (data.completed) {
          setHasCompleted(true);
          completionFired.current = true;
        }
      }
    } catch { /* ignore */ }
  };

  const saveProgress = useCallback((position: number, isCompleted = false) => {
    if (typeof window === 'undefined') return;
    try {
      const data: VideoProgress = {
        lesson_id: lessonId,
        progress: position,
        completed: isCompleted,
        last_position: position,
        updated_at: new Date().toISOString(),
      };
      localStorage.setItem(`video_progress_${lessonId}`, JSON.stringify(data));
    } catch { /* ignore */ }
  }, [lessonId]);

  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.duration) return;
    setCurrentTime(video.currentTime);
    if (Math.floor(video.currentTime) % 5 === 0) saveProgress(video.currentTime);
    if (video.currentTime / video.duration >= 0.95 && !completionFired.current) {
      completionFired.current = true;
      setHasCompleted(true);
      saveProgress(video.currentTime, true);
      onComplete?.();
    }
  }, [saveProgress, onComplete]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    setDuration(video.duration);
    const saved = typeof window !== 'undefined' && localStorage.getItem(`video_progress_${lessonId}`);
    if (saved) {
      const data = JSON.parse(saved);
      if (data.last_position > 0 && !data.completed) video.currentTime = data.last_position;
    }
  };

  const handleEnded = () => {
    if (!completionFired.current) {
      completionFired.current = true;
      setHasCompleted(true);
      saveProgress(duration, true);
      onComplete?.();
    }
  };

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  if (error) {
    return (
      <div className="aspect-video bg-[#041329] border border-white/5 flex flex-col items-center justify-center p-8">
        <p className="text-[10px] font-black text-[#C41E3A] uppercase tracking-widest mb-4">{error}</p>
        <button onClick={() => { setError(''); videoRef.current?.load(); }}
          className="px-4 py-2 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest">
          Tentar Novamente
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="aspect-video bg-black overflow-hidden">
        <video
          ref={videoRef}
          src={videoUrl}
          className="w-full h-full"
          controls
          controlsList="nodownload"
          playsInline
          preload="metadata"
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={handleLoadedMetadata}
          onEnded={handleEnded}
          onError={() => setError('Erro ao carregar vídeo.')}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        />
      </div>
      <div className="flex items-center justify-between text-sm text-gray-400">
        <span>{formatTime(currentTime)} / {formatTime(duration)}</span>
        {hasCompleted && (
          <span className="text-[#00F5FF] text-[9px] font-black uppercase tracking-widest">✓ Vídeo concluído</span>
        )}
      </div>
      {!playing && currentTime === 0 && (
        <button onClick={() => { videoRef.current?.play(); setPlaying(true); }}
          className="w-full px-4 py-3 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all">
          ▶ Iniciar Vídeo
        </button>
      )}
    </div>
  );
}

export function VideoPlayer(props: VideoPlayerProps) {
  if (!props.videoUrl) return null;
  if (isYouTubeUrl(props.videoUrl)) return <YouTubePlayer {...props} />;
  return <NativeVideoPlayer {...props} />;
}
