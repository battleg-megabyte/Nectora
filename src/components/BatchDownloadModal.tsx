import { useState, useRef, useEffect } from 'react';
import {
  Layers,
  Play,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Download,
  Trash2,
  Square,
  ExternalLink,
  RotateCw,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { MediaMetadata, QualityOption, DownloadHistoryItem } from '../types';
import { LunarAudioPlayer } from './LunarAudioPlayer';
import { ModalSheet } from './ModalSheet';
import { PlatformIcon } from './PlatformIcon';
import { DownloadNameModal, suggestBaseFilename } from './DownloadNameModal';

interface BatchItem {
  id: string;
  url: string;
  status: 'pending' | 'analyzing' | 'ready' | 'error';
  media?: MediaMetadata;
  error?: string;
  downloadState?: 'idle' | 'downloading' | 'completed' | 'error';
  downloadProgress?: number;
  downloadSpeed?: string;
  completedBlobUrl?: string;
  completedTitle?: string;
  completedResolution?: string;
  completedFormat?: 'mp3' | 'mp4';
}

interface BatchDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMedia: (media: MediaMetadata) => void;
  preferredResolution?: 'best' | 'mp3' | '360p' | '480p' | '720p' | '1080p';
  onSaveHistory?: (item: DownloadHistoryItem) => void;
  onRegisterBlob?: (streamUrl: string, blobUrl: string) => void;
}

export function BatchDownloadModal({
  isOpen,
  onClose,
  onSelectMedia,
  preferredResolution = 'best',
  onSaveHistory,
  onRegisterBlob,
}: BatchDownloadModalProps) {
  const [rawText, setRawText] = useState('');
  const [items, setItems] = useState<BatchItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeWatchItem, setActiveWatchItem] = useState<{
    title: string;
    blobUrl: string;
    resolution: string;
    format: 'mp3' | 'mp4';
  } | null>(null);
  const [pendingRenameItem, setPendingRenameItem] = useState<{
    itemId: string;
    media: MediaMetadata;
    quality: QualityOption;
  } | null>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const createdBlobsRef = useRef<string[]>([]);

  const revokeBatchBlobs = () => {
    for (const url of createdBlobsRef.current) {
      try {
        window.URL.revokeObjectURL(url);
      } catch {}
    }
    createdBlobsRef.current = [];
  };

  useEffect(() => {
    return () => {
      abortControllersRef.current.forEach((ctrl) => ctrl.abort());
      abortControllersRef.current.clear();
      revokeBatchBlobs();
    };
  }, []);

  const parsedUrlCount = rawText
    .split('\n')
    .map((u) => u.trim())
    .filter((u) => u.startsWith('http')).length;

  const handleParseUrls = () => {
    const urls: string[] = Array.from(
      new Set<string>(
        rawText
          .split('\n')
          .map((u) => u.trim())
          .filter((u) => u.length > 0 && u.startsWith('http'))
      )
    );

    if (urls.length === 0) return;

    const newItems: BatchItem[] = urls.map((url, idx) => ({
      id: `batch_${Date.now()}_${idx}`,
      url,
      status: 'pending',
    }));

    setItems(newItems);
  };

  const handleStartBatchAnalysis = async () => {
    if (items.length === 0 || isProcessing) return;
    setIsProcessing(true);

    const updated = [...items];
    const pendingIndices = updated
      .map((item, index) => (item.status !== 'ready' ? index : -1))
      .filter((index) => index !== -1);

    const concurrency = Math.min(3, Math.max(1, pendingIndices.length));
    let cursor = 0;

    const runWorker = async () => {
      while (cursor < pendingIndices.length) {
        const index = pendingIndices[cursor++];
        updated[index] = { ...updated[index], status: 'analyzing', error: undefined };
        setItems([...updated]);

        try {
          const res = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: updated[index].url }),
          });

          if (res.ok) {
            const data: MediaMetadata = await res.json();
            updated[index] = { ...updated[index], status: 'ready', media: data };
          } else {
            const errJson = await res.json().catch(() => ({}));
            updated[index] = {
              ...updated[index],
              status: 'error',
              error: errJson.error || 'Failed to extract media',
            };
          }
        } catch (err: any) {
          updated[index] = {
            ...updated[index],
            status: 'error',
            error: err?.message || 'Network error',
          };
        }

        setItems([...updated]);
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
    setIsProcessing(false);
  };

  const handleRetrySingleUrl = async (itemId: string, url: string) => {
    setItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, status: 'analyzing', error: undefined } : it))
    );
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (res.ok) {
        const data: MediaMetadata = await res.json();
        setItems((prev) =>
          prev.map((it) => (it.id === itemId ? { ...it, status: 'ready', media: data } : it))
        );
      } else {
        const errJson = await res.json().catch(() => ({}));
        setItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? { ...it, status: 'error', error: errJson.error || 'Failed to extract media' }
              : it
          )
        );
      }
    } catch (err: any) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? { ...it, status: 'error', error: err?.message || 'Network error' }
            : it
        )
      );
    }
  };

  const handleCancelBatchItem = (itemId: string) => {
    const controller = abortControllersRef.current.get(itemId);
    if (controller) {
      controller.abort();
      abortControllersRef.current.delete(itemId);
    }
    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? { ...it, downloadState: 'idle', downloadProgress: 0, downloadSpeed: undefined }
          : it
      )
    );
  };

  const resolveBatchQuality = (media: MediaMetadata): QualityOption | null => {
    if (preferredResolution === 'mp3') {
      return media.qualities.find((q) => q.format === 'mp3') || null;
    }
    return (
      (preferredResolution !== 'best'
        ? media.qualities.find((q) =>
            q.resolution.toLowerCase().includes(preferredResolution.toLowerCase())
          )
        : undefined) ||
      media.qualities.find((q) => q.format !== 'mp3') ||
      media.qualities[0] ||
      null
    );
  };

  const handleDownloadItem = async (
    itemId: string,
    media: MediaMetadata,
    customFilename?: string,
    customBaseName?: string
  ) => {
    const quality = resolveBatchQuality(media);
    if (!quality) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                downloadState: 'error',
                error:
                  preferredResolution === 'mp3'
                    ? 'No audio track found for MP3 conversion'
                    : 'No downloadable stream found',
              }
            : it
        )
      );
      return;
    }

    const existing = abortControllersRef.current.get(itemId);
    if (existing) existing.abort();

    const controller = new AbortController();
    abortControllersRef.current.set(itemId, controller);

    const rawFmt = quality.format.toLowerCase();
    const isAudioFormat = rawFmt === 'mp3';
    const fileExt: 'mp3' | 'mp4' = isAudioFormat ? 'mp3' : 'mp4';
    const downloadExt = fileExt;
    const displayRes = isAudioFormat
      ? quality.bitrateKbps
        ? `${quality.bitrateKbps} kbps`
        : '320 kbps'
      : quality.resolution;
    const defaultBase = suggestBaseFilename(media.title);
    const filename = customFilename || `${defaultBase}.${downloadExt}`;
    const displayTitle = customBaseName || media.title;
    const audioParam = quality.audioUrl ? `&audioUrl=${encodeURIComponent(quality.audioUrl)}` : '';
    const sizeParam = quality.fileSizeBytes ? `&fileSizeBytes=${quality.fileSizeBytes}` : '';
    const scaleParam =
      !isAudioFormat && !quality.isNative && quality.targetHeight && quality.targetHeight <= 720
        ? `&scaleHeight=${quality.targetHeight}`
        : '';
    const bitrateParam =
      isAudioFormat && quality.bitrateKbps ? `&bitrate=${quality.bitrateKbps}k` : '';
    const titleMetaParam =
      isAudioFormat && media.title ? `&title=${encodeURIComponent(media.title)}` : '';
    const artistMetaParam =
      isAudioFormat && media.author?.name ? `&artist=${encodeURIComponent(media.author.name)}` : '';
    const endpoint = `/api/download?url=${encodeURIComponent(quality.url)}${audioParam}&filename=${encodeURIComponent(filename)}&format=${downloadExt}&resolution=${quality.resolution}${sizeParam}${scaleParam}${bitrateParam}${titleMetaParam}${artistMetaParam}`;

    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? { ...it, downloadState: 'downloading', downloadProgress: 0, downloadSpeed: 'Connecting' }
          : it
      )
    );

    try {
      const res = await fetch(endpoint, { signal: controller.signal });
      if (!res.ok) throw new Error('Download stream failed');

      const headerLength = res.headers.get('content-length') || res.headers.get('x-expected-bytes');
      const expectedTotal = headerLength ? parseInt(headerLength, 10) : quality.fileSizeBytes || 0;

      if (!res.body) throw new Error('ReadableStream not supported');

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let receivedBytes = 0;
      const startTime = performance.now();
      let lastUIUpdate = performance.now();

      while (true) {
        if (controller.signal.aborted) {
          await reader.cancel();
          return;
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          receivedBytes += value.length;
          const now = performance.now();

          if (now - lastUIUpdate > 80) {
            lastUIUpdate = now;
            const elapsed = Math.max(0.1, (now - startTime) / 1000);
            const speed = receivedBytes / (1024 * 1024) / elapsed;
            const pct =
              expectedTotal > 0
                ? Math.min(99, Math.round((receivedBytes / expectedTotal) * 100))
                : Math.min(95, Math.round((receivedBytes / (receivedBytes + 2000000)) * 100));

            setItems((prev) =>
              prev.map((it) =>
                it.id === itemId
                  ? {
                      ...it,
                      downloadProgress: pct,
                      downloadSpeed: `${speed.toFixed(1)} MB/s`,
                    }
                  : it
              )
            );
          }
        }
      }

      if (controller.signal.aborted) return;

      if (receivedBytes <= 0) {
        throw new Error('Received empty stream from server');
      }

      const mimeType = downloadExt === 'mp3' ? 'audio/mpeg' : 'video/mp4';
      const blob = new Blob(chunks, { type: mimeType });
      const blobUrl = window.URL.createObjectURL(blob);
      createdBlobsRef.current.push(blobUrl);

      onRegisterBlob?.(quality.url, blobUrl);

      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                downloadState: 'completed',
                downloadProgress: 100,
                downloadSpeed: 'Saved',
                completedBlobUrl: blobUrl,
                completedTitle: displayTitle,
                completedResolution: displayRes,
                completedFormat: fileExt,
              }
            : it
        )
      );

      onSaveHistory?.({
        id: `${media.id}_${Date.now()}`,
        title: displayTitle,
        platform: media.platform,
        thumbnailUrl: media.thumbnailUrl,
        qualityLabel: quality.label,
        resolution: quality.resolution,
        format: quality.format,
        url: quality.url,
        audioUrl: quality.audioUrl,
        bitrateKbps: quality.bitrateKbps,
        downloadedAt: Date.now(),
        authorName: media.author.name,
        fileSizeFormatted: quality.fileSizeFormatted,
        savedFilename: filename,
      });

      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = blobUrl;
      a.download = filename;
      a.setAttribute('download', filename);
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 1500);
    } catch (err: any) {
      if (err.name === 'AbortError' || controller.signal.aborted) return;
      console.error('Batch item download failed:', err);
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId ? { ...it, downloadState: 'error', error: 'Download failed' } : it
        )
      );
    } finally {
      abortControllersRef.current.delete(itemId);
    }
  };

  const handleDownloadAllReady = () => {
    items
      .filter((it) => it.status === 'ready' && it.media && it.downloadState !== 'completed')
      .forEach((it, index) => {
        setTimeout(() => {
          if (it.media) handleDownloadItem(it.id, it.media);
        }, index * 600);
      });
  };

  const loadSampleBatch = () => {
    setRawText(
      [
        'https://www.w3schools.com/html/mov_bbb.mp4',
        'https://filesamples.com/samples/video/mp4/sample_960x540.mp4',
      ].join('\n')
    );
  };

  const readyCount = items.filter((it) => it.status === 'ready').length;
  const savedCount = items.filter((it) => it.downloadState === 'completed').length;

  return (
    <>
    <ModalSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="3xl"
      title="Batch Extraction Queue"
      subtitle={`Preset: ${preferredResolution.toUpperCase()} · ${
        items.length > 0
          ? `${items.length} queued · ${readyCount} ready · ${savedCount} saved`
          : 'Paste multiple links (one per line) to extract in sequence'
      }`}
      icon={<Layers className="w-4 h-4 text-rose-400" />}
      closeLabel="Close batch queue"
      onEscapeOverride={() => {
        if (pendingRenameItem) {
          setPendingRenameItem(null);
          return true;
        }
        if (activeWatchItem) {
          setActiveWatchItem(null);
          return true;
        }
        return false;
      }}
      bodyClassName="p-0"
      footer={
        readyCount > 0 ? (
          <div className="px-5 sm:px-6 py-4 pb-safe flex items-center justify-between gap-4">
            <span className="text-xs text-rose-100/70 font-mono tabular-nums">
              {readyCount} ready · {savedCount} saved
            </span>
            <button
              type="button"
              onClick={handleDownloadAllReady}
              className="flex items-center gap-2 px-5 min-h-[42px] rounded-full text-xs font-semibold bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 text-white border border-white/25 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download All Ready</span>
            </button>
          </div>
        ) : undefined
      }
    >
      {/* Inline Media Player */}
      <AnimatePresence>
        {activeWatchItem && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="p-5 sm:px-6 border-b border-rose-300/15 bg-black/35 space-y-3"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {activeWatchItem.title}
                </p>
                <p className="text-[11px] font-mono text-emerald-400 tabular-nums">
                  Local {activeWatchItem.format.toUpperCase()} · {activeWatchItem.resolution}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={activeWatchItem.blobUrl}
                  download={`${activeWatchItem.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'wukong_vid'}_${activeWatchItem.resolution}.${activeWatchItem.format}`}
                  className="flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-full bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 border border-white/25 text-xs font-semibold text-white transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Save</span>
                </a>
                <a
                  href={activeWatchItem.blobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 px-3.5 min-h-[36px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-rose-300/20 text-xs text-white transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>New Tab</span>
                </a>
                <button
                  type="button"
                  onClick={() => setActiveWatchItem(null)}
                  className="px-3.5 min-h-[36px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-rose-300/20 text-xs text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            {activeWatchItem.format === 'mp3' ? (
              <div className="py-1.5">
                <LunarAudioPlayer
                  src={activeWatchItem.blobUrl}
                  title={activeWatchItem.title}
                  autoPlay
                  compact
                />
              </div>
            ) : (
              <video
                src={activeWatchItem.blobUrl}
                controls
                autoPlay
                playsInline
                className="w-full max-h-[220px] sm:max-h-[240px] rounded-[22px] bg-black object-contain border border-rose-300/15"
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Open Input Area */}
      <div className="p-5 sm:px-6 border-b border-rose-300/15 space-y-3">
        <textarea
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder="https://www.tiktok.com/@user/video/...&#10;https://www.instagram.com/reel/...&#10;https://example.com/video.mp4"
          rows={3}
          className="w-full bg-white/[0.04] border border-rose-300/20 rounded-[20px] p-4 text-xs text-white placeholder-rose-100/40 focus:outline-none focus:border-rose-400 font-mono"
        />

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleParseUrls}
              disabled={parsedUrlCount === 0 || isProcessing}
              className="px-4 min-h-[40px] rounded-full text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.12] text-white border border-rose-300/20 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
            >
              Load Queue ({parsedUrlCount})
            </button>

            {!rawText.trim() && (
              <button
                type="button"
                onClick={loadSampleBatch}
                className="py-2 text-xs text-rose-100/65 hover:text-white underline underline-offset-4 decoration-rose-300/35 cursor-pointer"
              >
                Insert samples
              </button>
            )}
          </div>

          {items.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  abortControllersRef.current.forEach((ctrl) => ctrl.abort());
                  abortControllersRef.current.clear();
                  revokeBatchBlobs();
                  setItems([]);
                  setRawText('');
                  setActiveWatchItem(null);
                }}
                className="w-10 h-10 flex items-center justify-center rounded-full bg-white/[0.06] hover:bg-red-500/15 text-rose-100/65 hover:text-red-400 border border-rose-300/20 transition-colors cursor-pointer"
                title="Clear queue"
                aria-label="Clear queue"
              >
                <Trash2 className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleStartBatchAnalysis}
                disabled={isProcessing}
                className="flex items-center gap-1.5 px-5 min-h-[40px] rounded-full text-xs font-semibold bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 text-white border border-white/25 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
              >
                {isProcessing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current" />
                )}
                <span>{isProcessing ? 'Analyzing...' : 'Analyze All'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Open Hairline Queue Items */}
      <div className="px-5 sm:px-6 pb-4">
        {items.length === 0 ? (
          <div className="text-center py-10 text-rose-100/60 text-xs space-y-1">
            <p className="text-sm font-medium text-white">Queue is empty</p>
            <p>Paste one or more video URLs above and click Load Queue.</p>
          </div>
        ) : (
          <div className="divide-y divide-rose-300/15">
            {items.map((item, idx) => (
              <div
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between py-3.5 gap-3"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="text-xs font-mono text-rose-100/45 tabular-nums w-5 shrink-0">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  {item.media && (
                    <PlatformIcon
                      platform={item.media.platform}
                      className="h-5 min-w-[24px] shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate">
                      {item.media ? item.media.title : item.url}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] mt-0.5 font-mono tabular-nums flex-wrap">
                      {item.status === 'pending' && (
                        <span className="text-rose-100/50 font-sans">Queued</span>
                      )}
                      {item.status === 'analyzing' && (
                        <span className="flex items-center gap-1 text-rose-400 font-sans">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>Extracting...</span>
                        </span>
                      )}
                      {item.status === 'ready' && item.media && (
                        <span className="flex items-center gap-1.5 text-emerald-400 font-sans">
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span>
                            {item.media.qualities.length} streams
                            {item.media.durationFormatted
                              ? ` · ${item.media.durationFormatted}`
                              : ''}
                            {item.media.author?.name ? ` · ${item.media.author.name}` : ''}
                          </span>
                        </span>
                      )}
                      {item.status === 'error' && (
                        <span className="flex items-center gap-1 text-red-400 font-sans">
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          <span className="truncate">{item.error}</span>
                        </span>
                      )}

                      {item.downloadState === 'downloading' && (
                        <span className="text-pink-300">
                          · {item.downloadProgress ?? 0}%{' '}
                          {item.downloadSpeed ? `(${item.downloadSpeed})` : ''}
                        </span>
                      )}
                      {item.downloadState === 'completed' && (
                        <span className="text-emerald-300">
                          · Saved {item.completedFormat?.toUpperCase()}
                        </span>
                      )}
                    </div>

                    {item.downloadState === 'downloading' && (
                      <div className="w-full max-w-xs h-1.5 bg-white/10 rounded-full overflow-hidden mt-2">
                        <div
                          className="h-full bg-gradient-to-r from-rose-500 to-pink-400 rounded-full transition-all duration-150"
                          style={{ width: `${Math.max(4, item.downloadProgress || 0)}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {item.status === 'error' && (
                  <div className="flex items-center gap-2 shrink-0 pl-8 sm:pl-0">
                    <button
                      type="button"
                      onClick={() => handleRetrySingleUrl(item.id, item.url)}
                      className="flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-full text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-white border border-rose-300/20 transition-colors cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5 text-rose-300" />
                      <span>Retry</span>
                    </button>
                  </div>
                )}

                {item.status === 'ready' && item.media && (
                  <div className="flex items-center gap-2 shrink-0 pl-8 sm:pl-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (item.media) {
                          onSelectMedia(item.media);
                          onClose();
                        }
                      }}
                      className="px-3.5 min-h-[38px] rounded-full text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-white border border-rose-300/20 transition-colors cursor-pointer"
                    >
                      Inspect
                    </button>

                    {item.downloadState === 'downloading' ? (
                      <button
                        type="button"
                        onClick={() => handleCancelBatchItem(item.id)}
                        className="flex items-center gap-1 px-3.5 min-h-[38px] rounded-full text-xs font-semibold bg-red-500/15 hover:bg-red-500/25 text-red-200 border border-red-400/35 transition-colors cursor-pointer"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        <span>Stop</span>
                      </button>
                    ) : item.downloadState === 'completed' && item.completedBlobUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setActiveWatchItem({
                            title:
                              item.completedTitle || item.media?.title || 'Downloaded Media',
                            blobUrl: item.completedBlobUrl!,
                            resolution: item.completedResolution || 'MP4',
                            format: item.completedFormat || 'mp4',
                          })
                        }
                        className="flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-full text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>
                          {item.completedFormat === 'mp3' ? 'Play MP3' : 'Watch MP4'}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (!item.media) return;
                          const resolvedQ = resolveBatchQuality(item.media);
                          if (!resolvedQ) {
                            handleDownloadItem(item.id, item.media);
                            return;
                          }
                          setPendingRenameItem({
                            itemId: item.id,
                            media: item.media,
                            quality: resolvedQ,
                          });
                        }}
                        className="flex items-center gap-1.5 px-4 min-h-[38px] rounded-full text-xs font-semibold bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 text-white border border-white/25 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </ModalSheet>

    <DownloadNameModal
      isOpen={Boolean(pendingRenameItem)}
      onClose={() => setPendingRenameItem(null)}
      defaultBaseName={suggestBaseFilename(pendingRenameItem?.media.title)}
      format={pendingRenameItem?.quality.format === 'mp3' ? 'mp3' : 'mp4'}
      qualityLabel={pendingRenameItem?.quality.label || 'Media Download'}
      fileSizeFormatted={pendingRenameItem?.quality.fileSizeFormatted}
      onConfirm={(finalFilename, cleanBaseName) => {
        if (!pendingRenameItem) return;
        const target = pendingRenameItem;
        setPendingRenameItem(null);
        handleDownloadItem(target.itemId, target.media, finalFilename, cleanBaseName);
      }}
    />
    </>
  );
}
