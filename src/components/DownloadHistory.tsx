import { useState } from 'react';
import {
  History,
  Trash2,
  Download,
  Search,
  FileDown,
  Play,
  ExternalLink,
  Copy,
  Check,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { DownloadHistoryItem } from '../types';
import { PlatformIcon } from './PlatformIcon';
import { LunarAudioPlayer } from './LunarAudioPlayer';
import { ModalSheet } from './ModalSheet';
import { DownloadNameModal, suggestBaseFilename } from './DownloadNameModal';

interface DownloadHistoryProps {
  isOpen: boolean;
  onClose: () => void;
  history: DownloadHistoryItem[];
  downloadedBlobs?: Record<string, string>;
  onClearHistory: () => void;
  onDeleteItem: (id: string) => void;
}

export function DownloadHistory({
  isOpen,
  onClose,
  history,
  downloadedBlobs = {},
  onClearHistory,
  onDeleteItem,
}: DownloadHistoryProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [formatFilter, setFormatFilter] = useState<'all' | 'video' | 'audio'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activePlayerItem, setActivePlayerItem] = useState<{
    item: DownloadHistoryItem;
    src: string;
    isLocal: boolean;
  } | null>(null);
  const [pendingDownloadItem, setPendingDownloadItem] = useState<DownloadHistoryItem | null>(null);

  const filtered = history.filter((item) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      item.title.toLowerCase().includes(q) ||
      item.platform.toLowerCase().includes(q) ||
      item.qualityLabel.toLowerCase().includes(q) ||
      (item.authorName && item.authorName.toLowerCase().includes(q));
    const matchesPlatform =
      platformFilter === 'all' || item.platform.toLowerCase() === platformFilter;
    const fmtLower = item.format?.toLowerCase();
    const isAudio = fmtLower === 'mp3';
    const matchesFormat =
      formatFilter === 'all' || (formatFilter === 'audio' ? isAudio : !isAudio);
    return matchesSearch && matchesPlatform && matchesFormat;
  });

  const exportJson = () => {
    const dataStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(history, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `wukong_vid_history_${Date.now()}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const getPlatformIcon = (p: string) => {
    return <PlatformIcon platform={p} className="h-5 min-w-[26px] shrink-0" />;
  };

  const buildHistoryAudioParams = (item: DownloadHistoryItem) => {
    const fmtLower = item.format?.toLowerCase();
    if (fmtLower !== 'mp3') return '';
    const parts = [`&format=mp3`];
    if (item.audioUrl) parts.push(`&audioUrl=${encodeURIComponent(item.audioUrl)}`);
    if (item.bitrateKbps) parts.push(`&bitrate=${item.bitrateKbps}k`);
    if (item.title) parts.push(`&title=${encodeURIComponent(item.title)}`);
    if (item.authorName) parts.push(`&artist=${encodeURIComponent(item.authorName)}`);
    return parts.join('');
  };

  const handleOpenItemPlayer = (item: DownloadHistoryItem) => {
    const localBlob = downloadedBlobs[item.url];
    const extraParams = buildHistoryAudioParams(item);
    const src = localBlob || `/api/proxy-media?url=${encodeURIComponent(item.url)}${extraParams}`;
    setActivePlayerItem({
      item,
      src,
      isLocal: Boolean(localBlob),
    });
  };

  const handleCopyItemUrl = async (item: DownloadHistoryItem) => {
    try {
      await navigator.clipboard.writeText(item.url);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1600);
    } catch {}
  };

  return (
    <>
    <ModalSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title="Download History"
      subtitle={`${history.length} ${history.length === 1 ? 'record' : 'records'} stored locally on this device`}
      icon={<History className="w-4 h-4 text-rose-400" />}
      closeLabel="Close history"
      onEscapeOverride={() => {
        if (pendingDownloadItem) {
          setPendingDownloadItem(null);
          return true;
        }
        if (activePlayerItem) {
          setActivePlayerItem(null);
          return true;
        }
        return false;
      }}
      bodyClassName="p-0"
      subHeader={
        <div className="px-5 sm:px-6 pt-3.5 pb-2 border-b border-rose-300/15 space-y-2.5 bg-[#0D0510]/40">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-rose-100/50 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by title, creator, resolution, or source..."
                className="w-full min-h-[40px] bg-white/[0.05] border border-rose-300/20 rounded-full pl-10 pr-4 py-2 text-xs text-white placeholder-rose-100/40 focus:outline-none focus:border-rose-400"
              />
            </div>

            {history.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={exportJson}
                  className="flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-full text-xs font-medium bg-white/[0.05] hover:bg-white/[0.10] text-white border border-rose-300/20 transition-colors whitespace-nowrap cursor-pointer"
                  title="Export JSON"
                >
                  <FileDown className="w-3.5 h-3.5 text-rose-400" />
                  <span className="hidden sm:inline">Export</span>
                </button>

                <button
                  type="button"
                  onClick={onClearHistory}
                  className="flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-full text-xs font-medium bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-400/30 transition-colors whitespace-nowrap cursor-pointer"
                  title="Clear all history"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Clear</span>
                </button>
              </>
            )}
          </div>

          {history.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-5 overflow-x-auto pb-0.5">
                {['all', 'tiktok', 'instagram', 'facebook', 'direct'].map((plat) => {
                  const active = platformFilter === plat;
                  return (
                    <button
                      key={plat}
                      type="button"
                      onClick={() => setPlatformFilter(plat)}
                      className={`relative py-2 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active ? 'text-white font-semibold' : 'text-rose-100/55 hover:text-white'
                      }`}
                    >
                      <span>{plat}</span>
                      {active && (
                        <motion.span
                          layoutId="history-filter-underline"
                          transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                          className="absolute inset-x-0 bottom-0 h-0.5 bg-gradient-to-r from-rose-400 to-pink-400 rounded-full"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3 text-[11px] font-medium">
                {(['all', 'video', 'audio'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setFormatFilter(fmt)}
                    className={`capitalize transition-colors cursor-pointer ${
                      formatFilter === fmt
                        ? 'text-rose-300 font-semibold underline decoration-rose-400 underline-offset-4'
                        : 'text-rose-100/55 hover:text-white'
                    }`}
                  >
                    {fmt === 'all' ? 'All types' : fmt === 'audio' ? 'MP3 Audio' : 'Video'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      }
    >
      {/* Integrated Player */}
      <AnimatePresence>
        {activePlayerItem && (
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
                  {activePlayerItem.item.title}
                </p>
                <p className="text-[11px] font-mono text-rose-100/70 tabular-nums">
                  {activePlayerItem.isLocal ? 'Local downloaded file' : 'Stream preview'} ·{' '}
                  {activePlayerItem.item.format?.toLowerCase() === 'mp3' &&
                  activePlayerItem.item.bitrateKbps
                    ? `${activePlayerItem.item.bitrateKbps} kbps`
                    : activePlayerItem.item.resolution === 'audio'
                      ? '320 kbps'
                      : activePlayerItem.item.resolution}{' '}
                  · {activePlayerItem.item.format.toUpperCase()}
                  {activePlayerItem.item.fileSizeFormatted
                    ? ` · ${activePlayerItem.item.fileSizeFormatted}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={activePlayerItem.src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 px-3.5 min-h-[36px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-rose-300/20 text-xs text-white transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>New Tab</span>
                </a>
                <button
                  type="button"
                  onClick={() => setActivePlayerItem(null)}
                  className="px-3.5 min-h-[36px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-rose-300/20 text-xs text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            {activePlayerItem.item.format?.toLowerCase() === 'mp3' ? (
              <div className="py-1.5">
                <LunarAudioPlayer
                  src={activePlayerItem.src}
                  title={activePlayerItem.item.title}
                  autoPlay
                  compact
                />
              </div>
            ) : (
              <video
                src={activePlayerItem.src}
                controls
                autoPlay
                playsInline
                className="w-full max-h-[220px] sm:max-h-[240px] rounded-[22px] bg-black object-contain border border-rose-300/15"
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Open Hairline Records List */}
      <div className="px-5 sm:px-6 pb-4">
        {filtered.length === 0 ? (
          <div className="text-center py-12 text-rose-100/60 space-y-1.5">
            <History className="w-8 h-8 mx-auto text-rose-300/35" />
            <p className="text-sm font-medium text-white">No downloads found</p>
            <p className="text-xs">
              {history.length === 0
                ? 'Extracted and saved videos will appear here.'
                : 'Try adjusting your search query or filter.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-rose-300/15">
            {filtered.map((item) => {
              const hasLocalBlob = Boolean(downloadedBlobs[item.url]);
              const fmtLower = item.format?.toLowerCase();
              const isAudio = fmtLower === 'mp3';
              const isCopied = copiedId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between py-3.5 hover:bg-rose-400/[0.04] transition-colors gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex items-center justify-center shrink-0">
                      {getPlatformIcon(item.platform)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">
                        {item.savedFilename || item.title}
                      </p>
                      <div className="flex items-center gap-2 text-[11px] text-rose-100/60 mt-0.5 font-mono tabular-nums flex-wrap">
                        <span
                          className={
                            isAudio
                              ? 'text-rose-400 font-semibold'
                              : 'text-pink-400 font-semibold'
                          }
                        >
                          {isAudio && item.bitrateKbps
                            ? `${item.bitrateKbps} kbps`
                            : item.resolution === 'audio'
                              ? '320 kbps'
                              : item.resolution}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="uppercase">{item.format}</span>
                        {item.fileSizeFormatted && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.fileSizeFormatted}</span>
                          </>
                        )}
                        {item.authorName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans text-rose-100/70 truncate max-w-[120px]">
                              {item.authorName}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>
                          {new Date(item.downloadedAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 pl-10 sm:pl-0">
                    <button
                      type="button"
                      onClick={() => handleOpenItemPlayer(item)}
                      className={`flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        hasLocalBlob
                          ? 'bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 text-white border border-white/25'
                          : 'bg-white/[0.06] hover:bg-rose-500 text-white border border-rose-300/20'
                      }`}
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>
                        {isAudio
                          ? hasLocalBlob
                            ? `Play ${item.format.toUpperCase()}`
                            : 'Listen'
                          : hasLocalBlob
                            ? 'Watch MP4'
                            : 'Watch'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyItemUrl(item)}
                      className="w-9 h-9 flex items-center justify-center rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-white/80 hover:text-white border border-rose-300/20 transition-colors cursor-pointer"
                      title="Copy direct stream URL"
                      aria-label="Copy direct stream URL"
                    >
                      {isCopied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPendingDownloadItem(item)}
                      className="w-9 h-9 flex items-center justify-center rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-white/80 hover:text-white border border-rose-300/20 transition-colors cursor-pointer"
                      title="Download again"
                      aria-label="Download again"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteItem(item.id)}
                      className="w-9 h-9 flex items-center justify-center rounded-full bg-white/[0.06] hover:bg-red-500/15 text-rose-100/50 hover:text-red-400 border border-rose-300/20 transition-colors cursor-pointer"
                      title="Remove from history"
                      aria-label="Remove from history"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalSheet>

    <DownloadNameModal
      isOpen={Boolean(pendingDownloadItem)}
      onClose={() => setPendingDownloadItem(null)}
      defaultBaseName={suggestBaseFilename(
        pendingDownloadItem?.savedFilename || pendingDownloadItem?.title
      )}
      format={pendingDownloadItem?.format?.toLowerCase() === 'mp3' ? 'mp3' : 'mp4'}
      qualityLabel={pendingDownloadItem?.qualityLabel || 'Media Download'}
      fileSizeFormatted={pendingDownloadItem?.fileSizeFormatted}
      onConfirm={(finalFilename) => {
        if (!pendingDownloadItem) return;
        const fmt: 'mp3' | 'mp4' =
          pendingDownloadItem.format?.toLowerCase() === 'mp3' ? 'mp3' : 'mp4';
        const endpoint = `/api/download?url=${encodeURIComponent(
          pendingDownloadItem.url
        )}&filename=${encodeURIComponent(finalFilename)}&format=${fmt}${buildHistoryAudioParams(
          pendingDownloadItem
        )}`;
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = endpoint;
        a.download = finalFilename;
        a.setAttribute('download', finalFilename);
        document.body.appendChild(a);
        a.click();
        window.setTimeout(() => a.remove(), 1500);
        setPendingDownloadItem(null);
      }}
    />
    </>
  );
}
