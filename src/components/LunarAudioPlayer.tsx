import { useEffect, useRef, useState, ChangeEvent } from 'react';
import { Play, Pause, Volume2, VolumeX, Loader2, RotateCcw } from 'lucide-react';

interface LunarAudioPlayerProps {
  src: string;
  title?: string;
  fallbackDurationSeconds?: number;
  autoPlay?: boolean;
  preload?: 'none' | 'metadata' | 'auto';
  compact?: boolean;
  onReady?: () => void;
  onError?: () => void;
  onRetry?: () => void;
}

const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 2] as const;

function formatAudioTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function LunarAudioPlayer({
  src,
  title,
  fallbackDurationSeconds,
  autoPlay = false,
  preload = 'metadata',
  compact = false,
  onReady,
  onError,
  onRetry,
}: LunarAudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(
    fallbackDurationSeconds && isFinite(fallbackDurationSeconds) ? fallbackDurationSeconds : 0
  );
  const [speedIndex, setSpeedIndex] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    setStatus('loading');
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(
      fallbackDurationSeconds && isFinite(fallbackDurationSeconds) ? fallbackDurationSeconds : 0
    );
  }, [src, fallbackDurationSeconds]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = PLAYBACK_SPEEDS[speedIndex];
  }, [speedIndex, src, reloadNonce]);

  const effectiveDuration =
    isFinite(duration) && duration > 0
      ? duration
      : fallbackDurationSeconds && isFinite(fallbackDurationSeconds)
        ? fallbackDurationSeconds
        : 0;

  const progressPct =
    effectiveDuration > 0 ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100)) : 0;

  const handleTogglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
      return;
    }
    try {
      setIsBuffering(true);
      await el.play();
    } catch {
      setIsBuffering(false);
    }
  };

  const handleSeek = (e: ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    const el = audioRef.current;
    if (!el || !isFinite(val)) return;
    el.currentTime = val;
    setCurrentTime(val);
  };

  const handleCycleSpeed = () => {
    setSpeedIndex((prev) => (prev + 1) % PLAYBACK_SPEEDS.length);
  };

  const handleToggleMute = () => {
    const el = audioRef.current;
    if (!el) return;
    const next = !isMuted;
    el.muted = next;
    setIsMuted(next);
  };

  const handleRetryClick = () => {
    setStatus('loading');
    setIsPlaying(false);
    setIsBuffering(false);
    setReloadNonce((n) => n + 1);
    onRetry?.();
  };

  return (
    <div
      className={`w-full rounded-[24px] bg-[#100614]/85 border border-rose-300/20 ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3.5'
      } shadow-[0_12px_36px_-14px_rgba(0,0,0,0.85)] space-y-2.5`}
    >
      <audio
        key={`${src}::${reloadNonce}`}
        ref={audioRef}
        src={src}
        preload={preload}
        autoPlay={autoPlay}
        aria-label={title ? `Audio player: ${title}` : 'Audio player'}
        onLoadStart={() => {
          setStatus('loading');
        }}
        onLoadedMetadata={() => {
          const d = audioRef.current?.duration;
          if (d && isFinite(d) && d > 0) {
            setDuration(d);
          }
          setStatus('ready');
          setIsBuffering(false);
          onReady?.();
        }}
        onCanPlay={() => {
          const d = audioRef.current?.duration;
          if (d && isFinite(d) && d > 0) {
            setDuration(d);
          }
          setStatus('ready');
          setIsBuffering(false);
          onReady?.();
        }}
        onWaiting={() => {
          if (isPlaying) setIsBuffering(true);
        }}
        onPlaying={() => {
          setStatus('ready');
          setIsPlaying(true);
          setIsBuffering(false);
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          setIsPlaying(false);
          setIsBuffering(false);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setIsBuffering(false);
        }}
        onTimeUpdate={() => {
          const el = audioRef.current;
          if (el) {
            setCurrentTime(el.currentTime);
            if (el.duration && isFinite(el.duration) && el.duration > 0) {
              setDuration(el.duration);
            }
          }
        }}
        onError={() => {
          setStatus('error');
          setIsPlaying(false);
          setIsBuffering(false);
          onError?.();
        }}
        className="hidden"
      />

      {status === 'error' ? (
        <div className="flex items-center justify-between gap-3 py-1">
          <span className="text-xs text-rose-200/80 text-left">
            Audio preview unavailable — click Download or retry
          </span>
          <button
            type="button"
            onClick={handleRetryClick}
            className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-rose-300/25 text-xs font-medium text-white shrink-0 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5 text-rose-300" />
            <span>Retry</span>
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          {/* Play/Pause Orb */}
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
            className="w-10 h-10 rounded-full bg-gradient-to-br from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 border border-white/30 text-white flex items-center justify-center shrink-0 shadow-[0_0_20px_-2px_rgba(244,63,94,0.55)] transition-transform active:scale-95 cursor-pointer"
          >
            {isBuffering ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          {/* Scrubber + Timestamps */}
          <div className="flex-1 min-w-0 space-y-1">
            <div className="relative flex items-center h-4">
              <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden pointer-events-none">
                <div
                  className="h-full bg-gradient-to-r from-rose-400 via-pink-400 to-white rounded-full transition-all duration-100"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={effectiveDuration > 0 ? effectiveDuration : 100}
                step={0.1}
                value={effectiveDuration > 0 ? Math.min(currentTime, effectiveDuration) : 0}
                disabled={effectiveDuration <= 0}
                onChange={handleSeek}
                aria-label="Seek audio position"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-default"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-rose-100/70">
              <span className="flex items-center gap-1.5">
                {status === 'loading' && !isPlaying ? (
                  <span className="text-rose-200/75 font-sans">Buffering stream...</span>
                ) : (
                  <span>
                    {formatAudioTime(currentTime)}
                    {effectiveDuration > 0 ? ` / ${formatAudioTime(effectiveDuration)}` : ''}
                  </span>
                )}
              </span>

              {isPlaying && (
                <span className="inline-flex items-end gap-0.5 h-3" aria-hidden="true">
                  <span className="w-0.5 h-2 bg-rose-400 rounded-full animate-pulse" />
                  <span className="w-0.5 h-3 bg-pink-300 rounded-full animate-pulse" />
                  <span className="w-0.5 h-1.5 bg-rose-300 rounded-full animate-pulse" />
                </span>
              )}
            </div>
          </div>

          {/* Speed Toggle + Mute */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleCycleSpeed}
              aria-label={`Playback speed ${PLAYBACK_SPEEDS[speedIndex]}x`}
              title="Playback speed"
              className="px-2 min-h-[32px] rounded-full text-[11px] font-mono font-semibold text-rose-100/80 hover:text-white hover:bg-white/[0.08] border border-rose-300/15 transition-colors cursor-pointer"
            >
              {PLAYBACK_SPEEDS[speedIndex]}x
            </button>
            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className="w-8 h-8 rounded-full flex items-center justify-center text-rose-100/80 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5 text-rose-300" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
