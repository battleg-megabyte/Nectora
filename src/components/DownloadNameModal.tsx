import { useState, useEffect, useRef, FormEvent } from 'react';
import { Download, Film, Music, RotateCcw } from 'lucide-react';
import { ModalSheet } from './ModalSheet';

export interface DownloadNameModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultBaseName: string;
  format: 'mp3' | 'mp4';
  qualityLabel: string;
  fileSizeFormatted?: string;
  onConfirm: (finalFilenameWithExt: string, cleanBaseName: string) => void;
}

const KNOWN_EXT_REGEX =
  /(?:\.(?:mp4|mp3|m4a|webm|mov|mkv|avi|flv|wmv|ts|m4v|ogg|wav|flac|aac|html?))+$/i;

export function suggestBaseFilename(rawTitle?: string, suffix?: string): string {
  const cleanedTitle = (rawTitle || '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[/\\?%*:|"<>#&{}!~;`$+=@^]/g, ' ')
    .replace(KNOWN_EXT_REGEX, '')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s._-]+|[\s._-]+$/g, '');

  const base = cleanedTitle ? cleanedTitle.slice(0, 72).trim() : 'wukong_vid_media';
  if (!suffix) return base;
  const cleanSuffix = suffix.trim();
  return cleanSuffix ? `${base} (${cleanSuffix})` : base;
}

export function normalizeTypedDownloadFilename(
  rawTyped: string,
  format: 'mp3' | 'mp4',
  fallbackBase: string
): { baseName: string; fullFilename: string } {
  const safeExt: 'mp3' | 'mp4' = format === 'mp3' ? 'mp3' : 'mp4';
  const cleanFallback =
    fallbackBase
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/[/\\?%*:|"<>#&{}!~;`$+=@^]/g, '_')
      .replace(KNOWN_EXT_REGEX, '')
      .replace(/\s+/g, ' ')
      .trim() || 'wukong_vid_media';

  let clean = (rawTyped || '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(KNOWN_EXT_REGEX, '')
    .replace(/\.{2,}/g, '.')
    .replace(/[/\\?%*:|"<>#&{}!~;`$+=@^]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s._-]+|[\s._-]+$/g, '');

  if (!clean) {
    clean = cleanFallback;
  }

  if (clean.length > 100) {
    clean = clean.slice(0, 100).trim().replace(/^[\s._-]+|[\s._-]+$/g, '') || clean.slice(0, 100);
  }

  return {
    baseName: clean,
    fullFilename: `${clean}.${safeExt}`,
  };
}

export function DownloadNameModal({
  isOpen,
  onClose,
  defaultBaseName,
  format,
  qualityLabel,
  fileSizeFormatted,
  onConfirm,
}: DownloadNameModalProps) {
  const [typedName, setTypedName] = useState(defaultBaseName);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTypedName(defaultBaseName);
    const focusTimer = window.setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    }, 35);
    return () => window.clearTimeout(focusTimer);
  }, [isOpen, defaultBaseName]);

  const isAudio = format === 'mp3';
  const normalized = normalizeTypedDownloadFilename(typedName, format, defaultBaseName);
  const isModified = typedName.trim() !== defaultBaseName.trim();

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onConfirm(normalized.fullFilename, normalized.baseName);
  };

  return (
    <ModalSheet
      id="download-name-modal"
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title={isAudio ? 'Name Your MP3 File' : 'Name Your MP4 File'}
      subtitle={`${qualityLabel}${fileSizeFormatted ? ` · ${fileSizeFormatted}` : ''}`}
      icon={
        isAudio ? (
          <Music className="w-4 h-4 text-rose-400" />
        ) : (
          <Film className="w-4 h-4 text-pink-400" />
        )
      }
      closeLabel="Cancel naming"
      footer={
        <div className="px-5 sm:px-6 py-4 pb-safe flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 min-h-[40px] rounded-full text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-rose-100/80 hover:text-white border border-rose-300/20 transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            id="btn-confirm-download-name"
            type="submit"
            form="download-name-form"
            className="flex items-center justify-center gap-2 px-5 min-h-[42px] rounded-full text-xs font-semibold bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 text-white border border-white/25 transition-colors shadow-lg shadow-rose-950/60 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download {isAudio ? 'MP3' : 'MP4'}</span>
          </button>
        </div>
      }
    >
      <form id="download-name-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="custom-download-filename-input"
              className="text-xs font-medium text-white"
            >
              What do you want it to be named?
            </label>
            {isModified && (
              <button
                type="button"
                onClick={() => {
                  setTypedName(defaultBaseName);
                  inputRef.current?.focus();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-300 hover:text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset default</span>
              </button>
            )}
          </div>

          <div className="flex items-center bg-[#09030C] border border-rose-300/30 focus-within:border-rose-400 focus-within:ring-2 focus-within:ring-rose-500/20 rounded-2xl overflow-hidden transition-colors">
            <input
              ref={inputRef}
              id="custom-download-filename-input"
              type="text"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              maxLength={110}
              placeholder={defaultBaseName}
              aria-label={`Enter filename for ${format.toUpperCase()} download`}
              className="flex-1 min-w-0 bg-transparent px-4 py-3 text-sm text-white placeholder-rose-100/35 focus:outline-none"
            />
            <span className="px-3.5 py-3 text-xs font-mono font-semibold text-rose-300 border-l border-rose-300/15 bg-white/[0.03] select-none shrink-0">
              .{format}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1 text-[11px] text-rose-100/60">
          <span className="shrink-0">Final file name</span>
          <span className="font-mono text-white truncate max-w-[300px]" title={normalized.fullFilename}>
            {normalized.fullFilename}
          </span>
        </div>
      </form>
    </ModalSheet>
  );
}
