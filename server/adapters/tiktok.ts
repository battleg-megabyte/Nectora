import { PlatformAdapter, formatBytes, formatDuration } from './base.js';
import { AdapterResult, MediaMetadata, QualityOption } from '../types.js';
import { validateSafeUrl, safeFetch, sanitizeHttpUrl, getPlatformSecurityCookies } from '../security.js';
import { extractWithYtDlp } from './ytdlp.js';

function resolveTikWmUrl(raw: string): string {
  if (!raw) return '';
  const abs = raw.startsWith('http') ? raw : `https://www.tikwm.com${raw.startsWith('/') ? '' : '/'}${raw}`;
  return sanitizeHttpUrl(abs);
}

let tikWmLastStartedAt = 0;
let tikWmQueue: Promise<void> = Promise.resolve();

async function waitTikWmPacing(): Promise<void> {
  const prev = tikWmQueue;
  let release!: () => void;
  tikWmQueue = new Promise<void>((r) => {
    release = r;
  });
  await prev;
  try {
    const elapsed = Date.now() - tikWmLastStartedAt;
    if (elapsed < 1050) {
      await new Promise((r) => setTimeout(r, 1050 - elapsed));
    }
    tikWmLastStartedAt = Date.now();
  } finally {
    release();
  }
}

let sssTikQueue: Promise<void> = Promise.resolve();
let lastSssTikCallAt = 0;

async function scheduleSssTikSlot(): Promise<void> {
  const prev = sssTikQueue;
  let release!: () => void;
  sssTikQueue = new Promise<void>((r) => {
    release = r;
  });
  await prev;
  try {
    const elapsed = Date.now() - lastSssTikCallAt;
    if (elapsed < 280) {
      await new Promise((r) => setTimeout(r, 280 - elapsed));
    }
    lastSssTikCallAt = Date.now();
  } finally {
    release();
  }
}

export class TikTokAdapter implements PlatformAdapter {
  readonly platformName = 'TikTok';

  canHandle(url: string): boolean {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      return (
        host === 'tiktok.com' ||
        host === 'www.tiktok.com' ||
        host === 'vt.tiktok.com' ||
        host === 'vm.tiktok.com' ||
        host === 't.tiktok.com' ||
        host === 'm.tiktok.com' ||
        host.endsWith('.tiktok.com')
      );
    } catch {
      return false;
    }
  }

  async extract(url: string, cookies?: string): Promise<AdapterResult> {
    try {
      const safeCheck = await validateSafeUrl(url);
      if (!safeCheck.safe) {
        return { success: false, error: safeCheck.error || 'Invalid URL' };
      }

      const activeCookies = getPlatformSecurityCookies('tiktok', cookies);

      // Step 1: Resolve shortlinks (vt.tiktok.com / vm.tiktok.com / t.tiktok.com / /t/ / m.tiktok.com)
      let targetUrl = url.trim();
      const needsRedirectResolution =
        /^(https?:\/\/)?(vt|vm|t)\.tiktok\.com\//i.test(targetUrl) ||
        targetUrl.includes('/t/');

      if (needsRedirectResolution) {
        try {
          const { response: headRes, finalUrl } = await safeFetch(targetUrl, {
            method: 'GET',
            signal: AbortSignal.timeout(4000),
            headers: {
              'User-Agent':
                'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
              Cookie: activeCookies,
            },
          });
          await headRes.body?.cancel().catch(() => {});
          if (finalUrl && finalUrl !== targetUrl) {
            targetUrl = finalUrl;
          }
        } catch {
          // Handled redirect resolution fallback cleanly
        }
      }

      // Normalize /embed/v2/<id>, /embed/<id>, /v/<id>.html, or strip tracking query strings cleanly
      const idMatch = targetUrl.match(/\/(?:video|photo|v|embed(?:\/v2)?)\/(\d{10,25})/);
      const canonicalTiktokUrl =
        targetUrl.includes('/embed/') || targetUrl.includes('m.tiktok.com/v/')
          ? idMatch?.[1]
            ? `https://www.tiktok.com/@tiktok/video/${idMatch[1]}`
            : targetUrl
          : targetUrl;

      const extractViaTikWm = async (): Promise<AdapterResult> => {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            await waitTikWmPacing();
            const apiRes =
              attempt === 0
                ? await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(canonicalTiktokUrl)}&hd=1`, {
                    signal: AbortSignal.timeout(7000),
                    headers: {
                      'User-Agent':
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
                      Accept: 'application/json',
                    },
                  })
                : await fetch('https://www.tikwm.com/api/', {
                    method: 'POST',
                    signal: AbortSignal.timeout(7000),
                    headers: {
                      'User-Agent':
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
                      'Content-Type': 'application/x-www-form-urlencoded',
                      Accept: 'application/json',
                    },
                    body: `url=${encodeURIComponent(canonicalTiktokUrl)}&hd=1`,
                  });

            if (apiRes.ok) {
              const json: any = await apiRes.json();
              if (json && json.code === -1) {
                await new Promise((r) => setTimeout(r, 320));
                continue;
              }
              if (json && json.code === 0 && json.data) {
                const data = json.data;
                const videoId = data.id || idMatch?.[1] || `tiktok_${Date.now()}`;
                const title =
                  data.title || `TikTok video by ${data.author?.nickname || 'Creator'}`;
                const duration = Number(data.duration) || 0;
                const qualities: QualityOption[] = [];

                const isPhotoPost = Array.isArray(data.images) && data.images.length > 0;
                const rawPlayUrl = data.play ? resolveTikWmUrl(data.play) : '';
                const playUrl = rawPlayUrl && !rawPlayUrl.includes('.mp3') ? rawPlayUrl : '';
                const hdUrl = data.hdplay ? resolveTikWmUrl(data.hdplay) : '';

                if (hdUrl && hdUrl !== playUrl) {
                  qualities.push({
                    id: '1080p',
                    label: '1080p Full HD (No Watermark)',
                    resolution: '1080p',
                    format: 'mp4',
                    url: hdUrl,
                    isNative: true,
                    fileSizeBytes: data.hd_size,
                    fileSizeFormatted: formatBytes(data.hd_size),
                    hasAudio: true,
                  });
                }

                if (playUrl) {
                  qualities.push({
                    id: hdUrl && hdUrl !== playUrl ? '720p' : 'original_mp4',
                    label: 'HD MP4 (No Watermark)',
                    resolution: hdUrl && hdUrl !== playUrl ? '720p' : 'original',
                    format: 'mp4',
                    url: playUrl,
                    isNative: !hdUrl || hdUrl === playUrl,
                    fileSizeBytes: data.size,
                    fileSizeFormatted: formatBytes(data.size),
                    hasAudio: true,
                  });
                }

                const musicRaw = data.music || data.music_info?.play || (rawPlayUrl.includes('.mp3') ? rawPlayUrl : '');
                const musicResolved = musicRaw ? resolveTikWmUrl(musicRaw) : undefined;
                const primaryAudioSrc = musicResolved || playUrl || hdUrl || '';
                if (primaryAudioSrc) {
                  qualities.push({
                    id: 'audio',
                    label: `MP3 Audio · ${data.music_info?.title || 'Original Sound'}`,
                    resolution: 'audio',
                    format: 'mp3',
                    bitrateKbps: 320,
                    codec: 'MP3 320k',
                    url: primaryAudioSrc,
                    audioUrl: playUrl && playUrl !== primaryAudioSrc ? playUrl : undefined,
                    isNative: true,
                    hasAudio: true,
                  });
                }

                if (qualities.length > 0) {
                  const coverRaw = data.cover || data.origin_cover || data.images?.[0] || '';
                  const isAudioOnlyPost = isPhotoPost && !playUrl && !hdUrl;
                  const metadata: MediaMetadata = {
                    id: videoId,
                    originalUrl: url,
                    platform: 'tiktok',
                    title,
                    description: data.title || '',
                    author: {
                      name: data.author?.nickname || 'TikTok User',
                      username: data.author?.unique_id || 'tiktok_user',
                      avatarUrl: data.author?.avatar ? resolveTikWmUrl(data.author.avatar) : undefined,
                      profileUrl: data.author?.unique_id
                        ? `https://www.tiktok.com/@${data.author.unique_id}`
                        : canonicalTiktokUrl,
                    },
                    thumbnailUrl: coverRaw ? resolveTikWmUrl(coverRaw) : '',
                    durationSeconds: duration,
                    durationFormatted: formatDuration(duration),
                    qualities,
                    extractedAt: new Date().toISOString(),
                    sourceType: isAudioOnlyPost ? 'audio' : isPhotoPost ? 'clip' : 'video',
                  };

                  return { success: true, data: metadata };
                }
              }
            } else {
              await apiRes.body?.cancel().catch(() => {});
            }
          } catch {
            // Handled TikWM retry/fallback cleanly
          }
        }
        throw new Error('TikWM unavailable');
      };

      const extractViaSssTik = async (): Promise<AdapterResult> => {
        await scheduleSssTikSlot();
        const ssstikRes = await fetch('https://ssstik.io/abc?url=dl', {
          method: 'POST',
          signal: AbortSignal.timeout(5000),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'hx-request': 'true',
            'hx-target': 'target',
            'hx-current-url': 'https://ssstik.io/en',
          },
          body: `id=${encodeURIComponent(canonicalTiktokUrl)}&locale=en&tt=0`,
        });

        if (!ssstikRes.ok) {
          await ssstikRes.body?.cancel().catch(() => {});
          throw new Error(`SSSTik HTTP ${ssstikRes.status}`);
        }
        const html = await ssstikRes.text();
        if (!html || (!html.includes('tikcdn.io') && !html.includes('download_link') && !html.includes('data-directurl'))) {
          throw new Error('SSSTik challenge or empty response');
        }

        const authorMatch =
          html.match(/<h2>([^<]+)<\/h2>/) ||
          html.match(/class="result_author"[^>]*alt="([^"]+)"/);
        const authorName = authorMatch ? authorMatch[1].trim() : 'TikTok Creator';
        const avatarMatch = html.match(/class="result_author"[^>]*src="([^"]+)"/);
        const avatarUrl = avatarMatch ? sanitizeHttpUrl(avatarMatch[1]) || undefined : undefined;

        const descMatch = html.match(/<p class="maintext">([\s\S]*?)<\/p>/);
        const title = descMatch
          ? descMatch[1].replace(/<[^>]+>/g, '').trim()
          : `TikTok Video by ${authorName}`;

        const hdLinkMatch = html.match(/data-directurl="([^"]+)"/);
        const noWatermarkMatch =
          html.match(/href="([^"]+)"[^>]*class="[^"]*download_link\s+without_watermark[^"]*"/) ||
          html.match(/class="[^"]*download_link\s+without_watermark[^"]*"[^>]*href="([^"]+)"/) ||
          html.match(/(https:\/\/tikcdn\.io\/ssstik\/v\/[^\s"'<>]+)/i);
        const mp3Match =
          html.match(/href="([^"]+)"[^>]*class="[^"]*download_link\s+music[^"]*"/) ||
          html.match(/class="[^"]*download_link\s+music[^"]*"[^>]*href="([^"]+)"/);

        const qualities: QualityOption[] = [];
        const hdCandidate = sanitizeHttpUrl(hdLinkMatch?.[1]);
        const sdCandidate = sanitizeHttpUrl(noWatermarkMatch?.[1]);
        const mp3Candidate = sanitizeHttpUrl(mp3Match?.[1]);
        const hdUrl = hdCandidate || sdCandidate || null;
        const sdUrl = sdCandidate || hdUrl;

        if (hdUrl) {
          qualities.push({
            id: '1080p',
            label: 'HD MP4 (No Watermark)',
            resolution: 'original',
            format: 'mp4',
            url: hdUrl,
            isNative: true,
            hasAudio: true,
          });
        }

        if (sdUrl && sdUrl !== hdUrl) {
          qualities.push({
            id: '720p',
            label: 'Standard MP4 (No Watermark)',
            resolution: 'original',
            format: 'mp4',
            url: sdUrl,
            isNative: !hdUrl,
            hasAudio: true,
          });
        }

        const sssAudioSrc = mp3Candidate || sdUrl || hdUrl;
        if (sssAudioSrc) {
          qualities.push({
            id: 'audio',
            label: 'MP3 Audio (320 kbps)',
            resolution: 'audio',
            format: 'mp3',
            bitrateKbps: 320,
            codec: 'MP3 320k',
            url: sssAudioSrc,
            audioUrl: sdUrl && sdUrl !== sssAudioSrc ? sdUrl : undefined,
            isNative: true,
            hasAudio: true,
          });
        }

        if (qualities.length === 0) {
          throw new Error('SSSTik returned no links');
        }

        return {
          success: true,
          data: {
            id: idMatch?.[1] || `tiktok_${Date.now()}`,
            originalUrl: url,
            platform: 'tiktok',
            title,
            description: title,
            author: {
              name: authorName,
              username: authorName.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
              avatarUrl,
              profileUrl: sanitizeHttpUrl(canonicalTiktokUrl) || undefined,
            },
            thumbnailUrl: avatarUrl || '',
            durationSeconds: 0,
            durationFormatted: '',
            qualities,
            extractedAt: new Date().toISOString(),
            sourceType: 'video',
          },
        };
      };

      // Method A+B: Race SSSTik and TikWM concurrently — fastest valid result wins immediately
      try {
        const fastWinner = await Promise.any([extractViaSssTik(), extractViaTikWm()]);
        if (fastWinner.success && fastWinner.data) {
          return fastWinner;
        }
      } catch {
        // Both primary fast extractors failed; race yt-dlp + direct HTML hydration concurrently
      }

      const extractViaRehydration = async (): Promise<AdapterResult> => {
        const { response: pageRes } = await safeFetch(canonicalTiktokUrl, {
          signal: AbortSignal.timeout(5500),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
            Cookie: activeCookies,
          },
        });
        if (!pageRes.ok) {
          await pageRes.body?.cancel().catch(() => {});
          throw new Error(`TikTok HTTP ${pageRes.status}`);
        }
        const html = await pageRes.text();
        const rehydrationMatch = html.match(
          /<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/
        );
        if (!rehydrationMatch?.[1]) throw new Error('No TikTok rehydration JSON');
        const parsedJson = JSON.parse(rehydrationMatch[1]);
        const itemStruct =
          parsedJson?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
        const bitrates: any[] = itemStruct?.video?.bitrateInfo || [];
        const hdEntry = bitrates.find((b) => (b?.PlayAddr?.Height || 0) >= 1080 || String(b?.GearName || '').includes('1080'));
        const medEntry = bitrates.find((b) => (b?.PlayAddr?.Height || 0) >= 720);

        const playAddr = sanitizeHttpUrl(
          itemStruct?.video?.playAddr ||
            itemStruct?.video?.downloadAddr ||
            bitrates[0]?.PlayAddr?.UrlList?.[0]
        );
        const hdAddr = sanitizeHttpUrl(
          hdEntry?.PlayAddr?.UrlList?.[0] || medEntry?.PlayAddr?.UrlList?.[0] || playAddr
        );

        if (!playAddr || !hdAddr) throw new Error('Rehydration missing video URL');

        const duration = Number(itemStruct?.video?.duration) || 0;
        const medUrl = sanitizeHttpUrl(medEntry?.PlayAddr?.UrlList?.[0]);
        const musicPlay = sanitizeHttpUrl(itemStruct?.music?.playUrl);
        return {
          success: true,
          data: {
            id: itemStruct.id || idMatch?.[1] || `tiktok_${Date.now()}`,
            originalUrl: url,
            platform: 'tiktok',
            title: itemStruct.desc || 'TikTok Video',
            description: itemStruct.desc || '',
            author: {
              name: itemStruct.author?.nickname || 'TikTok Creator',
              username: itemStruct.author?.uniqueId || 'tiktok_user',
              avatarUrl: sanitizeHttpUrl(itemStruct.author?.avatarLarger || itemStruct.author?.avatarMedium) || undefined,
              profileUrl: itemStruct.author?.uniqueId
                ? `https://www.tiktok.com/@${itemStruct.author.uniqueId}`
                : canonicalTiktokUrl,
            },
            thumbnailUrl: sanitizeHttpUrl(itemStruct.video?.cover || itemStruct.video?.originCover),
            durationSeconds: duration,
            durationFormatted: formatDuration(duration),
            qualities: [
              {
                id: 'original_mp4',
                label: 'Original MP4 Stream',
                resolution: 'original',
                format: 'mp4',
                url: hdAddr,
                isNative: true,
                hasAudio: true,
              },
              ...(medUrl && medUrl !== hdAddr
                ? [
                    {
                      id: '720p',
                      label: '720p HD Stream',
                      resolution: '720p',
                      format: 'mp4' as const,
                      url: medUrl,
                      isNative: true,
                      hasAudio: true,
                    },
                  ]
                : []),
              {
                id: 'audio',
                label: 'MP3 Audio (320 kbps)',
                resolution: 'audio',
                format: 'mp3',
                bitrateKbps: 320,
                codec: 'MP3 320k',
                url: musicPlay || playAddr,
                audioUrl: musicPlay && playAddr !== musicPlay ? playAddr : undefined,
                isNative: true,
                hasAudio: true,
              },
            ],
            extractedAt: new Date().toISOString(),
            sourceType: 'video',
          },
        };
      };

      try {
        return await Promise.any([
          (async () => {
            const ytdlpResult = await extractWithYtDlp(canonicalTiktokUrl, 'tiktok', activeCookies);
            if (ytdlpResult.success && ytdlpResult.data) return ytdlpResult;
            throw new Error(ytdlpResult.error || 'yt-dlp failed');
          })(),
          extractViaRehydration(),
        ]);
      } catch {
        // Fall through cleanly
      }

      return {
        success: false,
        error:
          'Media could not be accessed. The TikTok video may be private, removed, or region-restricted.',
        statusCode: 404,
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to extract TikTok video' };
    }
  }
}
