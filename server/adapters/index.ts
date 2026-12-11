import { PlatformAdapter, formatBytes, formatDuration } from './base.js';
import { InstagramAdapter } from './instagram.js';
import { TikTokAdapter } from './tiktok.js';
import { FacebookAdapter } from './facebook.js';
import { TwitterAdapter } from './twitter.js';
import { RedditAdapter } from './reddit.js';
import { DirectMediaAdapter } from './direct.js';
import { GenericMediaAdapter } from './generic.js';
import {
  normalizeResolutionFromDimensions,
  parseDimensionsFromUrl,
  probeMediaStream,
  verifyDownloadableStream,
} from './probe.js';
import { AdapterResult, MediaMetadata, PlatformType, QualityOption } from '../types.js';

const TRACKING_PARAMS = new Set([
  'igsh',
  'igshid',
  'fbclid',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'is_from_webapp',
  'sender_device',
  '_r',
  '_t',
  's',
  't',
]);

function normalizeCacheKey(rawUrl: string, cookies?: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    const cookieTag = cookies ? `:${cookies.length}` : '';
    return `${parsed.toString()}${cookieTag}`;
  } catch {
    return rawUrl.trim();
  }
}

function parseResHeight(res: string, targetHeight?: number): number {
  if (targetHeight && targetHeight > 0) return targetHeight;
  const m = String(res || '').match(/(\d{3,4})p/i);
  return m ? parseInt(m[1], 10) : 0;
}

function formatQualityLabel(res: string, width?: number, height?: number, fallbackLabel?: string): string {
  const dims = width && height ? ` (${width}×${height})` : '';
  if (res === '2160p') return `4K Ultra HD 2160p${dims}`;
  if (res === '1440p') return `2K Quad HD 1440p${dims}`;
  if (res === '1080p') return `1080p Full HD${dims}`;
  if (res === '720p') return `720p HD${dims}`;
  if (res && res !== 'original') return `${res} Video${dims}`;
  return fallbackLabel || 'Original MP4';
}

async function enrichRealQualities(meta: MediaMetadata): Promise<MediaMetadata | null> {
  const existing = Array.isArray(meta.qualities) ? meta.qualities : [];
  if (existing.length === 0) return null;

  const rawVideos = existing.filter((q) => q.format !== 'mp3');
  const rawAudios = existing.filter((q) => q.format === 'mp3');

  // Deduplicate identical video stream URLs so we never list the same file twice
  const seenVideoUrls = new Set<string>();
  const uniqueVideos: QualityOption[] = [];
  for (const v of rawVideos) {
    if (!v.url || seenVideoUrls.has(v.url)) continue;
    seenVideoUrls.add(v.url);
    uniqueVideos.push(v);
    if (uniqueVideos.length >= 6) break;
  }

  // Collect all unique stream URLs (video, muxed audioUrl, and distinct raw audio) for parallel reachability check
  const urlsToVerify = new Set<string>();
  for (const v of uniqueVideos) {
    urlsToVerify.add(v.url);
    if (v.audioUrl) urlsToVerify.add(v.audioUrl);
  }
  for (const a of rawAudios) {
    if (a.url) urlsToVerify.add(a.url);
    if (a.audioUrl) urlsToVerify.add(a.audioUrl);
  }

  // Probe top stream(s) when missing dimensions/codec OR when we need to confirm audio presence on MP4
  const needsProbe = uniqueVideos
    .filter((v) => {
      const isHls = v.url.toLowerCase().includes('.m3u8');
      if (isHls) return false;
      const missingDims = !v.width || !v.height || !v.resolution || v.resolution === 'original';
      const missingCodec = !v.codec;
      const needsAudioCheck = !v.audioUrl && v.hasAudio !== false;
      return missingDims || missingCodec || needsAudioCheck;
    })
    .slice(0, 1);

  const reachMap = new Map<string, Awaited<ReturnType<typeof verifyDownloadableStream>>>();
  const probeMap = new Map<string, Awaited<ReturnType<typeof probeMediaStream>>>();

  const urlList = Array.from(urlsToVerify);
  const [reachResults, probeResults] = await Promise.all([
    Promise.all(urlList.map((u) => verifyDownloadableStream(u, meta.platform))),
    Promise.all(needsProbe.map((v) => probeMediaStream(v.url, meta.platform))),
  ]);

  urlList.forEach((u, idx) => reachMap.set(u, reachResults[idx]));
  needsProbe.forEach((v, idx) => probeMap.set(v.url, probeResults[idx]));

  const anyProbedSilentVideo = uniqueVideos.some((u) => {
    const p = probeMap.get(u.url);
    return Boolean(p?.probed && p.hasVideo && !p.hasAudio);
  });

  let detectedDuration = meta.durationSeconds || 0;
  const enrichedVideos: QualityOption[] = [];
  const audioCapableVideoUrls: Array<{ url: string; resHeight: number }> = [];
  const verifiedIsolatedAudios: QualityOption[] = [];

  for (let i = 0; i < uniqueVideos.length; i++) {
    const v = uniqueVideos[i];
    const reach = reachMap.get(v.url);
    if (!reach || !reach.ok) {
      // Strictly exclude any video URL that fails reachability / returns HTML / 403 / 404 / 0 bytes
      continue;
    }

    const probe = probeMap.get(v.url);
    if (probe?.probed && probe.durationSeconds && !detectedDuration) {
      detectedDuration = probe.durationSeconds;
    }

    if (probe?.probed && !probe.hasVideo && !probe.hasAudio) {
      continue;
    }

    // If ffprobe confirmed this stream is audio-only with no video tracks, route to verified audio instead of fake video
    if (probe?.probed && !probe.hasVideo && probe.hasAudio) {
      verifiedIsolatedAudios.push({
        id: 'audio',
        label: 'Original Audio (MP3)',
        resolution: 'audio',
        format: 'mp3',
        bitrateKbps: 320,
        url: v.url,
        isNative: true,
        fileSizeBytes: probe.fileSizeBytes || reach.fileSizeBytes || v.fileSizeBytes,
        fileSizeFormatted: formatBytes(probe.fileSizeBytes || reach.fileSizeBytes || v.fileSizeBytes),
        hasAudio: true,
      });
      continue;
    }

    // Verify optional separate audioUrl track
    let validAudioUrl = v.audioUrl;
    if (validAudioUrl) {
      const audReach = reachMap.get(validAudioUrl);
      if (!audReach || !audReach.ok) {
        validAudioUrl = undefined;
      }
    }

    const urlDims = parseDimensionsFromUrl(v.url);
    const width = probe?.width || v.width || urlDims.width;
    const height = probe?.height || v.height || urlDims.height;
    const realResolution =
      probe?.resolution ||
      (v.resolution && v.resolution.toLowerCase() !== 'original' ? v.resolution : undefined) ||
      normalizeResolutionFromDimensions(width, height) ||
      'original';

    const bytes = probe?.fileSizeBytes || (!reach.isHls ? reach.fileSizeBytes : undefined) || v.fileSizeBytes;
    const hasAudio =
      Boolean(validAudioUrl) ||
      (probe?.probed
        ? probe.hasAudio
        : v.hasAudio === false
          ? false
          : anyProbedSilentVideo && rawAudios.length === 0
            ? false
            : true);

    if (hasAudio) {
      audioCapableVideoUrls.push({
        url: validAudioUrl || v.url,
        resHeight: parseResHeight(realResolution, probe?.shortEdge || height),
      });
    }

    const label = formatQualityLabel(realResolution, width, height, v.label);
    const needsMp4Convert = /\.(webm|mov|mkv|avi|flv|ogv)(?:\?|$)/i.test(v.url);

    enrichedVideos.push({
      ...v,
      audioUrl: validAudioUrl,
      id: `${realResolution}_${i}`,
      resolution: realResolution,
      label,
      format: 'mp4',
      width,
      height,
      isNative: !needsMp4Convert,
      targetHeight: undefined,
      codec: probe?.vcodec || v.codec || 'H.264',
      fileSizeBytes: bytes,
      fileSizeFormatted: bytes ? formatBytes(bytes) : v.fileSizeFormatted,
      hasAudio,
    });
  }

  // Verify raw explicit audio entries (e.g. TikTok music .mp3 or direct .mp3/.m4a)
  for (const a of rawAudios) {
    if (!a.url) continue;
    const reach = reachMap.get(a.url);
    if (!reach || !reach.ok) continue;

    // Only accept as isolated audio if it wasn't simply an unverified clone of a silent video
    const matchingVideo = uniqueVideos.find((v) => v.url === a.url);
    const matchingProbe = probeMap.get(a.url);
    if (
      matchingVideo &&
      (matchingVideo.hasAudio === false || (matchingProbe?.probed && !matchingProbe.hasAudio))
    ) {
      continue;
    }
    verifiedIsolatedAudios.push({
      ...a,
      fileSizeBytes: reach.fileSizeBytes || a.fileSizeBytes,
      fileSizeFormatted: reach.fileSizeBytes ? formatBytes(reach.fileSizeBytes) : a.fileSizeFormatted,
    });
  }

  // Sort real video qualities from highest resolution to lowest cleanly
  enrichedVideos.sort((a, b) => {
    const ha = parseResHeight(a.resolution, a.width && a.height ? Math.min(a.width, a.height) : a.height);
    const hb = parseResHeight(b.resolution, b.width && b.height ? Math.min(b.width, b.height) : b.height);
    return hb - ha;
  });

  // Deduplicate identical resolution labels if two distinct URLs mapped to the same tier
  const seenResLabels = new Set<string>();
  const finalVideos = enrichedVideos.filter((v) => {
    const key = `${v.format}:${v.resolution.toLowerCase()}`;
    if (v.resolution !== 'original' && seenResLabels.has(key)) {
      return false;
    }
    seenResLabels.add(key);
    return true;
  });

  // Never return an audio-only fallback if this extraction promised video streams and ALL of them failed verification
  if (rawVideos.length > 0 && finalVideos.length === 0 && meta.sourceType !== 'audio') {
    const anyIsolatedFromProbe = verifiedIsolatedAudios.length > 0 && enrichedVideos.length === 0 && uniqueVideos.some((u) => probeMap.get(u.url)?.probed && !probeMap.get(u.url)?.hasVideo);
    if (!anyIsolatedFromProbe) {
      return null;
    }
  }

  // Build verified multi-bitrate MP3 (320k/192k/128k) options ONLY if verified audio exists
  const finalAudios: QualityOption[] = [];
  const primaryVerifiedAudio = verifiedIsolatedAudios[0];
  const smallestAudioVideo = [...audioCapableVideoUrls].sort((a, b) => a.resHeight - b.resHeight)[0];

  const looksLikeIsolatedAudio = (u?: string) => {
    if (!u) return false;
    const low = u.toLowerCase();
    return (
      low.includes('/dash_audio') ||
      low.includes('mime_type=audio') ||
      low.includes('type=audio') ||
      /\.(mp3|m4a|aac|opus|ogg|wav|flac)(?:\?|$)/i.test(low) ||
      (low.includes('.m3u8') && smallestAudioVideo?.url !== u)
    );
  };

  let chosenAudioUrl = '';
  let backupAudioUrl: string | undefined;

  if (finalVideos.length === 0 && primaryVerifiedAudio?.url) {
    chosenAudioUrl = primaryVerifiedAudio.url;
  } else if (audioCapableVideoUrls.length > 0) {
    const progressiveVideoUrl = finalVideos.find((v) => !v.audioUrl && v.hasAudio)?.url;
    const explicitAudioTrack = finalVideos.find((v) => v.audioUrl)?.audioUrl;
    const verifiedMusicUrl = verifiedIsolatedAudios.find((a) => looksLikeIsolatedAudio(a.url))?.url;

    chosenAudioUrl =
      explicitAudioTrack ||
      verifiedMusicUrl ||
      smallestAudioVideo?.url ||
      primaryVerifiedAudio?.url ||
      '';

    const backupCandidates = [
      progressiveVideoUrl,
      primaryVerifiedAudio?.url,
      finalVideos.find((v) => v.hasAudio)?.url,
    ].filter((u): u is string => Boolean(u && u !== chosenAudioUrl && reachMap.get(u)?.ok));
    backupAudioUrl = backupCandidates[0];
  } else if (primaryVerifiedAudio?.url && looksLikeIsolatedAudio(primaryVerifiedAudio.url)) {
    chosenAudioUrl = primaryVerifiedAudio.url;
  }

  if (chosenAudioUrl) {
    const estBytes = (kbps: number, fallbackNative?: boolean) => {
      if (fallbackNative && finalVideos.length === 0 && primaryVerifiedAudio?.fileSizeBytes) {
        return primaryVerifiedAudio.fileSizeBytes;
      }
      return detectedDuration > 0 ? Math.round((kbps * 1000 * detectedDuration) / 8) : undefined;
    };

    const isNativeMp3Source =
      finalVideos.length === 0 &&
      (primaryVerifiedAudio?.url?.toLowerCase().includes('.mp3') || primaryVerifiedAudio?.isNative === true);

    const audioSpecs: Array<{
      id: string;
      label: string;
      bitrateKbps: number;
      codec: string;
      nativeSize?: boolean;
    }> = [
      {
        id: 'mp3_320k',
        label: isNativeMp3Source ? 'Original Audio · MP3 (320 kbps)' : 'MP3 Audio · Studio (320 kbps)',
        bitrateKbps: 320,
        codec: 'MP3 320k',
        nativeSize: true,
      },
      { id: 'mp3_192k', label: 'MP3 Audio · Balanced (192 kbps)', bitrateKbps: 192, codec: 'MP3 192k' },
      { id: 'mp3_128k', label: 'MP3 Audio · Compact (128 kbps)', bitrateKbps: 128, codec: 'MP3 128k' },
    ];

    for (const spec of audioSpecs) {
      const b = estBytes(spec.bitrateKbps, spec.nativeSize);
      finalAudios.push({
        id: spec.id,
        label: spec.label,
        resolution: 'audio',
        format: 'mp3',
        url: chosenAudioUrl,
        audioUrl: backupAudioUrl,
        isNative: spec.bitrateKbps === 320 ? isNativeMp3Source : false,
        bitrateKbps: spec.bitrateKbps,
        codec: spec.codec,
        fileSizeBytes: b,
        fileSizeFormatted: b ? formatBytes(b) : undefined,
        hasAudio: true,
      });
    }
  }

  const verifiedQualities = [...finalVideos, ...finalAudios];
  if (verifiedQualities.length === 0) {
    return null;
  }

  return {
    ...meta,
    sourceType: finalVideos.length === 0 && finalAudios.length > 0 ? 'audio' : meta.sourceType,
    durationSeconds: detectedDuration || meta.durationSeconds,
    durationFormatted:
      meta.durationFormatted || (detectedDuration > 0 ? formatDuration(detectedDuration) : undefined),
    qualities: verifiedQualities,
  };
}

export class AdapterManager {
  private adapters: PlatformAdapter[];
  private cache = new Map<string, { expiresAt: number; result: AdapterResult }>();
  private inFlight = new Map<string, Promise<AdapterResult>>();
  private readonly maxCacheEntries = 200;
  private readonly cacheTtlMs = 180000;

  constructor() {
    this.adapters = [
      new TikTokAdapter(),
      new InstagramAdapter(),
      new FacebookAdapter(),
      new TwitterAdapter(),
      new RedditAdapter(),
      new DirectMediaAdapter(),
      new GenericMediaAdapter(),
    ];
  }

  public detectPlatform(url: string): PlatformType {
    if (!url || typeof url !== 'string') return 'unsupported';
    const trimmed = url.trim().toLowerCase();

    if (trimmed.includes('tiktok.com')) return 'tiktok';
    if (trimmed.includes('instagram.com') || trimmed.includes('instagr.am')) return 'instagram';
    if (
      trimmed.includes('facebook.com') ||
      trimmed.includes('fb.watch') ||
      trimmed.includes('fb.me') ||
      trimmed.includes('fb.com')
    ) {
      return 'facebook';
    }
    if (
      trimmed.includes('twitter.com') ||
      trimmed.includes('x.com') ||
      trimmed.includes('fxtwitter.com') ||
      trimmed.includes('vxtwitter.com')
    ) {
      return 'twitter';
    }
    if (trimmed.includes('reddit.com') || trimmed.includes('v.redd.it') || trimmed.includes('redd.it')) {
      return 'reddit';
    }
    if (trimmed.includes('pinterest.com') || trimmed.includes('pin.it')) return 'pinterest';
    if (trimmed.includes('vimeo.com')) return 'vimeo';
    if (trimmed.includes('threads.net') || trimmed.includes('threads.com')) return 'threads';

    const directExtensions = ['.mp4', '.m4v', '.webm', '.mov', '.m3u8', '.ts', '.mp3', '.ogg', '.wav', '.m4a', '.aac', '.flac'];
    if (directExtensions.some((ext) => trimmed.includes(ext))) return 'direct';
    if (trimmed.startsWith('http')) return 'direct';
    return 'unsupported';
  }

  public async extract(url: string, cookies?: string): Promise<AdapterResult> {
    if (!url || typeof url !== 'string') {
      return { success: false, error: 'Empty or missing URL parameter.' };
    }

    const trimmed = url.trim();
    const cacheKey = normalizeCacheKey(trimmed, cookies);
    const now = Date.now();

    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now && cached.result.success && cached.result.data) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return {
        success: true,
        data: {
          ...cached.result.data,
          originalUrl: trimmed,
        },
      };
    }

    const activeFlight = this.inFlight.get(cacheKey);
    if (activeFlight) {
      const shared = await activeFlight;
      if (shared.success && shared.data) {
        return {
          success: true,
          data: {
            ...shared.data,
            originalUrl: trimmed,
          },
        };
      }
      return shared;
    }

    const execution = this.extractUncached(trimmed, cookies);
    this.inFlight.set(cacheKey, execution);

    try {
      const result = await execution;
      if (result.success && result.data) {
        if (this.cache.size >= this.maxCacheEntries) {
          const oldestKey = this.cache.keys().next().value;
          if (oldestKey) this.cache.delete(oldestKey);
        }
        this.cache.set(cacheKey, {
          expiresAt: Date.now() + this.cacheTtlMs,
          result,
        });
      }
      return result;
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }

  private async extractUncached(trimmed: string, cookies?: string): Promise<AdapterResult> {
    let matchedAdapterError: AdapterResult | null = null;
    for (const adapter of this.adapters) {
      if (adapter.canHandle(trimmed)) {
        const res = await adapter.extract(trimmed, cookies);
        if (res.success && res.data) {
          const verified = await enrichRealQualities(res.data);
          if (verified) {
            return {
              success: true,
              data: verified,
            };
          }
          if (!matchedAdapterError && adapter.platformName !== 'Direct Media') {
            matchedAdapterError = {
              success: false,
              error: 'Extracted media links were unreachable or returned no downloadable video.',
              statusCode: 404,
            };
          }
          continue;
        }
        if (!matchedAdapterError && res.error && adapter.platformName !== 'Direct Media') {
          matchedAdapterError = res;
        }
      }
    }

    if (matchedAdapterError) {
      return matchedAdapterError;
    }

    return {
      success: false,
      error: 'Unable to detect a streamable video from this URL. Verify the link is public and contains a video.',
      statusCode: 404,
    };
  }
}

export const adapterManager = new AdapterManager();
