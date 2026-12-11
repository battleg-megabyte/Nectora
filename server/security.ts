import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';

export type AllowedMediaFormat = 'mp4' | 'mp3';
export type AllowedAudioBitrate = '320k' | '192k' | '128k';
export type AllowedScaleHeight = 2160 | 1440 | 1080 | 720 | 480 | 360;

/**
 * Checks whether an IPv4 or IPv6 address is private, loopback, link-local, metadata, or reserved.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = (rawIp || '').trim().replace(/^\[|\]$/g, '').split('%')[0];
  if (!net.isIP(ip)) {
    return true; // Invalid IP is treated as unsafe
  }

  // IPv4 Checks
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) {
      return true;
    }

    const [a, b] = parts;

    // Loopback (127.0.0.0/8)
    if (a === 127) return true;
    // Unspecified (0.0.0.0/8)
    if (a === 0) return true;
    // Private Network 10.0.0.0/8
    if (a === 10) return true;
    // Private Network 172.16.0.0/12 (172.16 - 172.31)
    if (a === 172 && b >= 16 && b <= 31) return true;
    // Private Network 192.168.0.0/16
    if (a === 192 && b === 168) return true;
    // Link-Local & AWS/GCP/Azure Cloud Metadata (169.254.0.0/16)
    if (a === 169 && b === 254) return true;
    // Carrier-grade NAT (100.64.0.0/10) + Alibaba Cloud metadata (100.100.100.200)
    if (a === 100 && b >= 64 && b <= 127) return true;
    // IETF Protocol Assignments / Benchmarking / Test networks
    if (a === 192 && b === 0 && parts[2] === 0) return true;
    if (a === 192 && b === 0 && parts[2] === 2) return true;
    if (a === 198 && b >= 18 && b <= 19) return true;
    if (a === 198 && b === 51 && parts[2] === 100) return true;
    if (a === 203 && b === 0 && parts[2] === 113) return true;
    // Multicast & Reserved (224.0.0.0/4, 240.0.0.0/4)
    if (a >= 224) return true;

    return false;
  }

  // IPv6 Checks
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    // Loopback
    if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') return true;
    // Unspecified
    if (normalized === '::' || normalized === '0:0:0:0:0:0:0:0') return true;
    // Unique Local Address (fc00::/7, fd00::/8) incl. AWS IPv6 IMDS (fd00:ec2::254)
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    // Link-Local (fe80::/10)
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true;
    }
    // Multicast (ff00::/8)
    if (normalized.startsWith('ff')) return true;
    // NAT64 (64:ff9b::/96)
    if (normalized.startsWith('64:ff9b:')) return true;
    // IPv4-mapped IPv6 dotted (::ffff:127.0.0.1) or hex (::ffff:7f00:1)
    if (normalized.includes('::ffff:')) {
      const ipv4Part = normalized.split('::ffff:')[1];
      if (ipv4Part && net.isIPv4(ipv4Part)) {
        return isPrivateOrReservedIp(ipv4Part);
      }
      const hexPair = ipv4Part?.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        const mappedIpv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIp(mappedIpv4);
      }
      return true;
    }
    return false;
  }

  return true;
}

const SAFE_HOST_CACHE_TTL_MS = 60_000;
const SAFE_HOST_CACHE_MAX = 500;
const safePublicHostCache = new Map<string, number>();

/**
 * Validates a target URL against SSRF attacks by checking the scheme, credentials,
 * host, and performing DNS resolution to verify all resolved IPs are public.
 */
export async function validateSafeUrl(
  rawUrl: string
): Promise<{ safe: boolean; error?: string; parsedUrl?: URL }> {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { safe: false, error: 'Empty or invalid URL.' };
  }

  if (/[\x00-\x1f\x7f]/.test(rawUrl)) {
    return { safe: false, error: 'URL contains forbidden control characters.' };
  }

  if (rawUrl.length > 8192) {
    return { safe: false, error: 'URL exceeds maximum length.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, error: 'Invalid URL format.' };
  }

  // Protocol validation: Strictly http: or https:
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { safe: false, error: 'Only HTTP and HTTPS protocols are permitted.' };
  }

  // Reject embedded userinfo credentials (e.g. https://user:pass@127.0.0.1/)
  if (parsed.username || parsed.password) {
    return { safe: false, error: 'Embedded URL credentials are prohibited.' };
  }

  // Strip IPv6 square brackets before IP & host checks
  const rawHost = parsed.hostname.toLowerCase();
  const hostname = rawHost.replace(/^\[|\]$/g, '');

  // Strictly excluded platforms
  if (
    hostname === 'youtube.com' ||
    hostname === 'youtu.be' ||
    hostname === 'youtubekids.com' ||
    hostname.endsWith('.youtube.com') ||
    hostname.endsWith('.youtube-nocookie.com') ||
    hostname.endsWith('.youtubekids.com') ||
    hostname.endsWith('.youtube.googleapis.com')
  ) {
    return { safe: false, error: 'YouTube URLs are excluded under platform policy.' };
  }

  // Explicit blacklist checks (loopback, mDNS, internal, cloud metadata hostnames)
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata.goog' ||
    hostname === 'metadata' ||
    hostname === '169.254.169.254' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '::1' ||
    hostname === '::'
  ) {
    return { safe: false, error: 'Access to internal, loopback, or metadata hosts is prohibited.' };
  }

  // If the hostname is already an IP address, validate directly
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      return { safe: false, error: 'Target IP address is restricted.' };
    }
    return { safe: true, parsedUrl: parsed };
  }

  const now = Date.now();
  const cachedExpiry = safePublicHostCache.get(hostname);
  if (cachedExpiry && cachedExpiry > now) {
    return { safe: true, parsedUrl: parsed };
  }

  // Perform DNS resolution to inspect ALL resolved addresses
  try {
    const addresses = await dns.lookup(hostname, { all: true });
    if (!addresses || addresses.length === 0) {
      return { safe: false, error: 'Could not resolve domain name.' };
    }

    for (const addr of addresses) {
      if (isPrivateOrReservedIp(addr.address)) {
        return { safe: false, error: 'Target resolves to a restricted network address.' };
      }
    }
  } catch (err: any) {
    return { safe: false, error: `DNS resolution failed: ${err?.message || 'Host not found'}` };
  }

  if (safePublicHostCache.size >= SAFE_HOST_CACHE_MAX) {
    const oldest = safePublicHostCache.keys().next().value;
    if (oldest) safePublicHostCache.delete(oldest);
  }
  safePublicHostCache.set(hostname, now + SAFE_HOST_CACHE_TTL_MS);

  return { safe: true, parsedUrl: parsed };
}

/**
 * Performs an HTTP fetch while validating every redirect hop via validateSafeUrl()
 * to prevent redirect-based SSRF bypasses.
 */
export async function safeFetch(
  initialUrl: string,
  init: RequestInit = {},
  maxRedirects = 5
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await validateSafeUrl(currentUrl);
    if (!check.safe) {
      throw new Error(check.error || 'Redirect target blocked by SSRF policy.');
    }

    const res = await fetch(currentUrl, {
      ...init,
      redirect: 'manual',
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) {
        return { response: res, finalUrl: currentUrl };
      }
      if (hop === maxRedirects) {
        throw new Error('Too many upstream redirects.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error('Exceeded maximum safe redirect hops.');
}

/**
 * Validates that a remote URL is safe to pass as an FFmpeg `-i` input (no flag/CRLF/scheme injection).
 */
export function validateFfmpegRemoteUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('-')) return false;
  if (/[\r\n\0\s]/.test(url)) return false;
  return url.startsWith('https://') || url.startsWith('http://');
}

/**
 * Sanitizes untrusted external URLs (thumbnails, avatars, profiles, extracted media links),
 * rejecting dangerous schemes such as javascript:, data:, vbscript:, file:, or CRLF payloads.
 */
export function sanitizeHttpUrl(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!trimmed || trimmed.length > 8192) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    if (parsed.username || parsed.password) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

const TRACKING_QUERY_PARAMS = new Set([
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
  'rdid',
  'share_url',
]);

/**
 * Removes benign share-tracking query parameters while preserving media ID parameters (e.g. ?v=123).
 */
export function stripTrackingParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

/**
 * Pure deterministic unpacker for Dean Edwards (p,a,c,k) and SnapSave (h,u,n,t,e,r)
 * obfuscated HTML payloads — strictly zero eval() or new Function().
 */
export function unpackPackedJs(scriptText: string): string {
  if (!scriptText || typeof scriptText !== 'string') return '';

  // 1) SnapSave / SnapTik style 6-argument cipher:
  // eval(function(h,u,n,t,e,r){...}("encoded", uNum, "alphabet", tNum, eBase, 0))
  const hunterMatch = scriptText.match(
    /\}\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*(\d+)\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)\s*\)?/
  );
  if (hunterMatch) {
    try {
      const h = hunterMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      const alphabet = hunterMatch[3].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      const tOffset = Number(hunterMatch[4]);
      const base = Number(hunterMatch[5]);
      if (base >= 2 && base < alphabet.length) {
        const delim = alphabet[base];
        const charMap = new Map<string, number>();
        for (let j = 0; j < alphabet.length; j++) {
          charMap.set(alphabet[j], j);
        }
        const segments = h.split(delim);
        const bytes: number[] = [];
        for (const seg of segments) {
          if (!seg) continue;
          let val = 0;
          let valid = true;
          for (let i = 0; i < seg.length; i++) {
            const digit = charMap.get(seg[i]);
            if (digit === undefined) {
              valid = false;
              break;
            }
            val = val * base + digit;
          }
          if (valid) {
            const code = val - tOffset;
            if (code >= 0 && code <= 255) {
              bytes.push(code);
            } else if (code > 255) {
              return decodeHtmlFromUtf8Chars(segments, charMap, base, tOffset);
            }
          }
        }
        if (bytes.length > 0) {
          return Buffer.from(bytes).toString('utf8');
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  // 2) Dean Edwards Packer: }('packed',radix,count,'dict|words'.split('|'),0,{})
  const pMatch = scriptText.match(
    /\}\(\s*(['"])((?:\\.|(?!\1)[\s\S])*)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])((?:\\.|(?!\5)[\s\S])*)\5\.split\(\s*(['"])\|\7\s*\)/
  );
  if (pMatch) {
    try {
      const packed = pMatch[2].replace(/\\(['"\\])/g, '$1');
      const radix = Number(pMatch[3]) || 36;
      const dict = pMatch[6].split('|');
      return packed.replace(/\b[0-9a-zA-Z]+\b/g, (token) => {
        const idx = parseBaseInt(token, radix);
        return idx >= 0 && idx < dict.length && dict[idx] ? dict[idx] : token;
      });
    } catch {
      // Fall through cleanly
    }
  }

  // 3) Direct innerHTML assignment without packing (sometimes returned unencrypted)
  const directHtml = scriptText.match(/innerHTML\s*=\s*"((?:[^"\\]|\\.)+)"/);
  if (directHtml?.[1]) {
    return directHtml[1].replace(/\\"/g, '"').replace(/\\\//g, '/').replace(/\\n/g, '\n');
  }

  return '';
}

function decodeHtmlFromUtf8Chars(
  segments: string[],
  charMap: Map<string, number>,
  base: number,
  tOffset: number
): string {
  let out = '';
  for (const seg of segments) {
    if (!seg) continue;
    let val = 0;
    for (let i = 0; i < seg.length; i++) {
      const digit = charMap.get(seg[i]);
      if (digit === undefined) continue;
      val = val * base + digit;
    }
    const code = val - tOffset;
    if (code >= 0) out += String.fromCharCode(code);
  }
  return out;
}

function parseBaseInt(token: string, radix: number): number {
  const digits = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let result = 0;
  for (let i = 0; i < token.length; i++) {
    const val = digits.indexOf(token[i]);
    if (val < 0 || val >= radix) return -1;
    result = result * radix + val;
  }
  return result;
}

export function sanitizeMediaFormat(raw?: string): AllowedMediaFormat | null {
  const fmt = (raw || 'mp4').toLowerCase().trim();
  if (fmt === 'mp4' || fmt === 'mp3') {
    return fmt;
  }
  return null;
}

export function sanitizeAudioBitrate(raw?: string, fallback: AllowedAudioBitrate = '320k'): AllowedAudioBitrate {
  const clean = (raw || '').toLowerCase().trim();
  if (clean === '320k' || clean === '192k' || clean === '128k') {
    return clean;
  }
  return fallback;
}

export function sanitizeVideoHeight(raw?: string): AllowedScaleHeight | undefined {
  const n = Number(raw);
  if (n === 2160 || n === 1440 || n === 1080 || n === 720 || n === 480 || n === 360) {
    return n;
  }
  return undefined;
}

/**
 * Sanitizes a filename to protect against path traversal, CRLF header injection, and malicious characters.
 * Ensures the extension is strictly an allowlisted media format (.mp4, .mp3).
 */
export function sanitizeFilename(rawName: string, defaultExt: string = 'mp4'): string {
  const safeExt = sanitizeMediaFormat(defaultExt) || 'mp4';

  if (!rawName || typeof rawName !== 'string') {
    return `wukong_vid_${Date.now()}.${safeExt}`;
  }

  // Remove null bytes and control chars (stops CRLF header injection)
  let clean = rawName.replace(/[\x00-\x1f\x7f]/g, '');
  // Remove path traversal components (Windows + POSIX)
  clean = path.basename(clean.replace(/\\/g, '/'));
  // Strip any accidental known media or web extensions at the end (preserves intentional dots like "v2.0" or "Pt. 1")
  clean = clean.replace(
    /(?:\.(?:mp4|mp3|m4a|webm|mov|mkv|avi|flv|wmv|ts|m4v|ogg|wav|flac|aac|html?))+$/i,
    ''
  );
  // Collapse suspicious dot runs
  clean = clean.replace(/\.{2,}/g, '.');
  // Replace invalid filesystem/header characters across Windows, Mac, Linux, Android, iOS
  clean = clean.replace(/[/\\?%*:|"<>#&{}!~;`$+=@^]/g, '_');
  // Normalize redundant whitespace
  clean = clean.replace(/\s+/g, ' ');
  // Trim spaces, underscores, and dots from ends
  clean = clean.trim().replace(/^[\s._-]+|[\s._-]+$/g, '');

  if (!clean) {
    clean = `wukong_vid_${Date.now()}`;
  }

  if (clean.length > 100) {
    clean = clean.slice(0, 100).trim().replace(/^[\s._-]+|[\s._-]+$/g, '') || clean.slice(0, 100);
  }

  return `${clean}.${safeExt}`;
}

export function sanitizeId3Metadata(raw?: string, maxLen: number = 120): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Sanitizes and validates cookie strings to prevent header injection while preserving
 * standard key=value pairs, session tokens, and security cookies.
 */
export function sanitizeCookieHeader(rawCookies?: string): string {
  if (!rawCookies || typeof rawCookies !== 'string') return '';

  // Strip dangerous CRLF/control injection characters while preserving cookie key=value formatting
  const clean = rawCookies.replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (clean.length > 16384) {
    return clean.slice(0, 16384);
  }
  return clean;
}

/**
 * Generates platform-specific security cookies (e.g. CSRF, device identifiers, guest sessions)
 * to ensure upstream endpoints do not block requests for missing security cookies.
 */
export function getPlatformSecurityCookies(platform: string, customCookies?: string): string {
  const custom = sanitizeCookieHeader(customCookies);

  const generateBase64Token = (length: number) => {
    const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let res = '';
    for (let i = 0; i < length; i++) {
      res += charset.charAt(crypto.randomInt(0, charset.length));
    }
    return res;
  };

  const randomHex = (len: number) =>
    crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len);

  if (platform === 'facebook') {
    // Parse any existing cookies provided by the client/user
    const customMap = new Map<string, string>();
    if (custom) {
      custom.split(';').forEach((part) => {
        const [k, ...v] = part.trim().split('=');
        if (k) customMap.set(k.trim(), v.join('=').trim());
      });
    }

    // Required Facebook / Meta security & bot-protection cookies
    const defaults: Record<string, string> = {
      datr: generateBase64Token(24),
      sb: generateBase64Token(24),
      dpr: '2',
      wd: '1920x1080',
      ps_l: '1',
      ps_n: '1',
      locale: 'en_US',
      noscript: '1',
    };

    // User/client supplied cookies take precedence over generated defaults
    for (const [key, value] of customMap.entries()) {
      defaults[key] = value;
    }

    return Object.entries(defaults)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  if (platform === 'instagram') {
    const customMap = new Map<string, string>();
    if (custom) {
      custom.split(';').forEach((part) => {
        const [k, ...v] = part.trim().split('=');
        if (k) customMap.set(k.trim(), v.join('=').trim());
      });
    }

    const csrf = randomHex(32);
    const mid = `Z${randomHex(24)}`;
    const igDid = `${randomHex(8)}-${randomHex(4)}-${randomHex(4)}-${randomHex(4)}-${randomHex(12)}`.toUpperCase();
    const defaults: Record<string, string> = {
      csrftoken: csrf,
      mid: mid,
      ig_did: igDid,
      ig_nrcb: '1',
      dpr: '2',
      wd: '1920x1080',
      datr: generateBase64Token(24),
    };

    for (const [key, value] of customMap.entries()) {
      defaults[key] = value;
    }

    return Object.entries(defaults)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  if (platform === 'tiktok') {
    const customMap = new Map<string, string>();
    if (custom) {
      custom.split(';').forEach((part) => {
        const [k, ...v] = part.trim().split('=');
        if (k) customMap.set(k.trim(), v.join('=').trim());
      });
    }

    const defaults: Record<string, string> = {
      ttwid: `1%7C${randomHex(32)}`,
      msToken: randomHex(64),
      odin_tt: randomHex(32),
    };

    for (const [key, value] of customMap.entries()) {
      defaults[key] = value;
    }

    return Object.entries(defaults)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  if (platform === 'twitter' || platform === 'x') {
    const customMap = new Map<string, string>();
    if (custom) {
      custom.split(';').forEach((part) => {
        const [k, ...v] = part.trim().split('=');
        if (k) customMap.set(k.trim(), v.join('=').trim());
      });
    }

    const defaults: Record<string, string> = {
      guest_id: `v1%3A${Date.now()}`,
      personalization_id: `"v1_${Date.now()}"`,
    };

    for (const [key, value] of customMap.entries()) {
      defaults[key] = value;
    }

    return Object.entries(defaults)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  return custom || '';
}
