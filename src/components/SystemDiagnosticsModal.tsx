import { useState, useEffect } from 'react';
import {
  Activity,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { ModalSheet } from './ModalSheet';

interface DownloadCheckResult {
  id: string;
  name: string;
  platform: string;
  status: 'pass' | 'warn' | 'fail';
  latencyMs: number;
  bytesVerified: number;
  qualitiesFound: string[];
  details: string;
}

interface DownloadSuiteResponse {
  timestamp: string;
  allPassed: boolean;
  summary: {
    total: number;
    passed: number;
    warned: number;
    failed: number;
  };
  results: DownloadCheckResult[];
}

interface SystemDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatBytesShort(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function SystemDiagnosticsModal({
  isOpen,
  onClose,
}: SystemDiagnosticsModalProps) {
  const [downloadData, setDownloadData] = useState<DownloadSuiteResponse | null>(null);
  const [loadingDownloads, setLoadingDownloads] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [checkFilter, setCheckFilter] = useState<'all' | 'audio' | 'video' | 'issues'>('all');

  const runDownloadTests = async () => {
    try {
      setLoadingDownloads(true);
      const start = performance.now();
      const res = await fetch('/api/test-downloads');
      const end = performance.now();
      setLatencyMs(Math.round(end - start));
      const json: DownloadSuiteResponse = await res.json();
      setDownloadData(json);
    } catch (e) {
      console.error('Stream check error:', e);
    } finally {
      setLoadingDownloads(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      runDownloadTests();
    }
  }, [isOpen]);

  const filteredResults = (downloadData?.results || []).filter((item) => {
    if (checkFilter === 'issues') return item.status !== 'pass';
    const text = `${item.name} ${item.qualitiesFound.join(' ')} ${item.details}`.toLowerCase();
    const isAudioCheck =
      text.includes('mp3') || text.includes('audio');
    if (checkFilter === 'audio') return isAudioCheck;
    if (checkFilter === 'video') return !isAudioCheck;
    return true;
  });

  const issueCount =
    (downloadData?.summary.warned || 0) + (downloadData?.summary.failed || 0);

  return (
    <ModalSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title="Stream & Format Verification"
      subtitle="Live extraction & stream verification across MP4 & MP3 formats"
      icon={<Activity className="w-4 h-4 text-rose-400" />}
      closeLabel="Close stream check"
      bodyClassName="p-0"
      subHeader={
        <div>
          {/* Summary Strip */}
          <div className="grid grid-cols-3 divide-x divide-rose-300/15 border-b border-rose-300/15 bg-[#0D0510]/35">
            <div className="px-2 sm:px-4 py-3 text-center">
              <span className="text-[11px] text-rose-100/60 block">Stream Checks</span>
              <span className="text-xs font-mono font-semibold text-emerald-400 mt-0.5 block tabular-nums">
                {downloadData
                  ? `${downloadData.summary.passed} / ${downloadData.summary.total} PASS`
                  : loadingDownloads
                    ? 'Testing...'
                    : 'Pending'}
              </span>
            </div>
            <div className="px-2 sm:px-4 py-3 text-center">
              <span className="text-[11px] text-rose-100/60 block">Formats Active</span>
              <span className="text-xs font-mono font-semibold text-rose-400 mt-0.5 block tabular-nums">
                MP4 · MP3
              </span>
            </div>
            <div className="px-2 sm:px-4 py-3 text-center">
              <span className="text-[11px] text-rose-100/60 block">Suite Round-Trip</span>
              <span className="text-xs font-mono font-semibold text-pink-300 mt-0.5 block tabular-nums">
                {latencyMs !== null ? `${latencyMs} ms` : 'Measuring...'}
              </span>
            </div>
          </div>

          {downloadData && !loadingDownloads && (
            <div className="px-5 sm:px-6 py-2 border-b border-rose-300/15 flex items-center gap-5 overflow-x-auto text-xs font-medium bg-[#0A040D]/50">
              {(
                [
                  { id: 'all', label: `All (${downloadData.results.length})` },
                  { id: 'video', label: 'Video / Container' },
                  { id: 'audio', label: 'MP3 Audio' },
                  { id: 'issues', label: `Issues (${issueCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCheckFilter(tab.id)}
                  className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    checkFilter === tab.id
                      ? 'text-white font-semibold underline decoration-rose-400 underline-offset-4'
                      : 'text-rose-100/55 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>
      }
      footer={
        <div className="px-5 sm:px-6 py-4 pb-safe flex items-center justify-between gap-4">
          <span className="text-[11px] text-rose-100/60 font-mono tabular-nums">
            {downloadData?.timestamp
              ? `Completed ${new Date(downloadData.timestamp).toLocaleTimeString()}`
              : 'Live verification suite'}
          </span>
          <button
            type="button"
            onClick={runDownloadTests}
            disabled={loadingDownloads}
            className="flex items-center gap-1.5 px-5 min-h-[40px] rounded-full text-xs font-semibold bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 text-white border border-white/25 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDownloads ? 'animate-spin' : ''}`} />
            <span>Re-run Stream Check</span>
          </button>
        </div>
      }
    >
      <div className="px-5 sm:px-6">
        {loadingDownloads && (
          <div className="flex flex-col items-center justify-center py-12 gap-2.5 text-rose-100/65">
            <RefreshCw className="w-5 h-5 animate-spin text-rose-400" />
            <span className="text-xs font-medium text-center">
              Running live extraction &amp; stream tests across MP4 &amp; MP3 tiers...
            </span>
          </div>
        )}

        {!loadingDownloads && downloadData && (
          <div className="divide-y divide-rose-300/15">
            {filteredResults.length === 0 ? (
              <div className="py-10 text-center text-xs text-rose-100/60">
                No stream checks match this filter.
              </div>
            ) : (
              filteredResults.map((t) => (
                <div
                  key={t.id}
                  className="flex items-start justify-between py-3.5 gap-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {t.status === 'pass' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                    ) : t.status === 'warn' ? (
                      <AlertTriangle className="w-4 h-4 text-rose-400 mt-0.5 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-xs font-semibold text-white">{t.name}</p>
                        <span className="text-[11px] font-mono text-pink-300 tabular-nums">
                          {t.platform} · {t.latencyMs}ms
                          {t.bytesVerified > 0 ? ` · ${formatBytesShort(t.bytesVerified)}` : ''}
                        </span>
                      </div>
                      <p className="text-[11px] text-rose-100/65 mt-0.5 font-mono break-words">
                        {t.details}
                      </p>
                      {t.qualitiesFound.length > 0 && (
                        <p className="text-[11px] text-rose-200/55 mt-0.5 font-mono truncate">
                          Streams: {t.qualitiesFound.slice(0, 6).join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>

                  <span
                    className={`text-[11px] font-mono font-semibold shrink-0 uppercase ${
                      t.status === 'pass'
                        ? 'text-emerald-400'
                        : t.status === 'warn'
                          ? 'text-rose-400'
                          : 'text-red-400'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </ModalSheet>
  );
}
