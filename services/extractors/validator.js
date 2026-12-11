const axios = require('axios');
const crypto = require('crypto');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const M3U8_CACHE_TTL_MS = 45000;
const HLS_RELAY_TTL_MS = 3 * 60 * 60 * 1000;
const m3u8Cache = new Map();
const pathQualityCache = new Map();
const hlsRelayStore = new Map();

function getPathKey(url) {
    try {
        const u = new URL(url);
        return `${u.hostname}${u.pathname}`;
    } catch (_) {
        return String(url || '').split('?')[0];
    }
}

function setBoundedCache(map, key, value, maxSize = 200) {
    if (map.size >= maxSize) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, { value, expiresAt: Date.now() + M3U8_CACHE_TTL_MS });
}

function getValidCache(map, key) {
    const entry = map.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        map.delete(key);
        return null;
    }
    return entry.value;
}

/**
 * Maps width/height dimensions to standard quality tier, accounting for ultrawide cinema aspect ratios (e.g. 1920x800 vs 1720x720).
 */
function classifyResolution(width, height) {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (!w && !h) return null;
    if (w >= 3800 || h >= 2000) return '4k';
    if (w >= 1880 || h >= 1000) return '1080p';
    if (w >= 1200 || h >= 700) return '720p';
    if (w >= 800 || h >= 460) return '480p';
    return '360p';
}

const QUALITY_RANK = { '360p': 1, '480p': 2, '720p': 3, '1080p': 4, '4k': 5 };

/**
 * Parses an HLS master/media playlist text for highest quality tier and, when multi-bitrate,
 * extracts distinct per-quality variant URLs (including muxed -vX-aY streams like Vimeos).
 */
function parseHlsMasterInfo(m3u8Text, baseUrl = null) {
    if (!m3u8Text || typeof m3u8Text !== 'string' || !m3u8Text.includes('#EXT')) {
        return { quality: null, bestUrl: null, variants: [] };
    }

    const lines = m3u8Text.split(/\r?\n/);
    const hasSeparateAudio = /#EXT-X-MEDIA:[^\r\n]*TYPE=AUDIO/i.test(m3u8Text);
    const rawVariants = [];
    let bestRank = 0;
    let bestQuality = null;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;

        const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
        const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
        const w = resMatch ? parseInt(resMatch[1], 10) : 0;
        const h = resMatch ? parseInt(resMatch[2], 10) : 0;
        const bw = bwMatch ? parseInt(bwMatch[1], 10) : 0;
        const q = resMatch ? classifyResolution(w, h) : null;
        const rank = QUALITY_RANK[q] || 0;

        if (rank > bestRank) {
            bestRank = rank;
            bestQuality = q;
        }

        // Locate the URI line immediately following #EXT-X-STREAM-INF
        let uri = null;
        for (let j = i + 1; j < lines.length; j++) {
            const next = lines[j].trim();
            if (!next) continue;
            if (next.startsWith('#')) {
                if (next.startsWith('#EXT-X-STREAM-INF:')) break;
                continue;
            }
            uri = next;
            break;
        }

        if (uri) {
            let resolvedUri = uri;
            if (baseUrl && !/^https?:\/\//i.test(uri)) {
                try {
                    resolvedUri = new URL(uri, baseUrl).href;
                } catch (_) { }
            }
            rawVariants.push({
                url: resolvedUri,
                quality: q,
                rank,
                pixels: w * h,
                bandwidth: bw
            });
        }
    }

    let bestUrl = null;
    const distinctVariants = [];
    if (rawVariants.length >= 2) {
        rawVariants.sort((a, b) => (b.rank - a.rank) || (b.pixels - a.pixels) || (b.bandwidth - a.bandwidth));
        const seenTiers = new Set();
        for (const v of rawVariants) {
            if (!v.quality || !v.url || !/^https?:\/\//i.test(v.url)) continue;
            const isMuxedVariant = !hasSeparateAudio || /-v\d+-a\d+\.m3u8/i.test(v.url);
            if (!isMuxedVariant) continue;
            if (seenTiers.has(v.quality)) continue;
            seenTiers.add(v.quality);
            distinctVariants.push({ quality: v.quality, url: v.url });
        }
        if (distinctVariants.length > 0) {
            bestUrl = distinctVariants[0].url;
        }
    }

    const singleUrl = rawVariants.length === 1 && rawVariants[0].url && /^https?:\/\//i.test(rawVariants[0].url)
        ? rawVariants[0].url
        : null;

    return { quality: bestQuality, bestUrl, singleUrl, variants: distinctVariants };
}

/**
 * Extracts the highest video quality tier present in an HLS master/media playlist text.
 */
function parseQualityFromM3u8(m3u8Text) {
    return parseHlsMasterInfo(m3u8Text).quality;
}

/**
 * Inspects an HLS playlist URL (reusing cached manifest when available) to detect true resolution
     * and resolve the direct highest-bitrate variant URL when multiple qualities exist.
     */
async function inspectHlsMaster(url, headers = {}, timeoutMs = 1600) {
    if (!url || typeof url !== 'string' || !url.includes('.m3u8')) {
        return { quality: null, bestUrl: null };
    }

    const cachedEntry = getValidCache(m3u8Cache, url);
    if (cachedEntry) {
        const cachedText = typeof cachedEntry === 'string' ? cachedEntry : cachedEntry.text;
        const cachedBase = typeof cachedEntry === 'string' ? url : (cachedEntry.finalUrl || url);
        const info = parseHlsMasterInfo(cachedText, cachedBase);
        if (info.quality) setBoundedCache(pathQualityCache, getPathKey(url), info.quality);
        return info;
    }

    try {
        const res = await axios.get(url, {
            headers: {
                'User-Agent': DEFAULT_UA,
                ...headers
            },
            timeout: timeoutMs,
            maxRedirects: 3,
            responseType: 'text',
            validateStatus: (s) => s >= 200 && s < 400
        });
        const text = typeof res.data === 'string' ? res.data : '';
        if (!text.includes('#EXT')) return { quality: null, bestUrl: null };
        const finalUrl = res.request?.res?.responseUrl || url;
        setBoundedCache(m3u8Cache, url, { text, finalUrl });
        const info = parseHlsMasterInfo(text, finalUrl);
        if (info.quality) setBoundedCache(pathQualityCache, getPathKey(url), info.quality);
        return info;
    } catch (_) {
        return { quality: null, bestUrl: null };
    }
}

/**
 * Inspects an HLS playlist URL (reusing cached manifest when available) to detect true resolution.
 */
async function detectHlsQuality(url, headers = {}, timeoutMs = 1600) {
    if (!url || typeof url !== 'string' || !url.includes('.m3u8')) return null;

    const pathKey = getPathKey(url);
    const cachedQuality = getValidCache(pathQualityCache, pathKey);
    if (cachedQuality) return cachedQuality;

    const info = await inspectHlsMaster(url, headers, timeoutMs);
    return info.quality;
}

/**
 * Fast stream link alive validator
 * Discards streams if they return 404/410 OR if an m3u8 returns an HTML error page (DMCA, File deleted).
 */
async function isStreamAlive(url, headers = {}, timeoutMs = 2000) {
    if (!url || typeof url !== 'string' || !url.startsWith('http')) return false;

    try {
        const isM3u8 = url.includes('.m3u8');
        if (isM3u8) {
            const cachedText = getValidCache(m3u8Cache, url);
            if (cachedText) return true;
        } else {
            // Para archivos directos (.mp4, etc.), evitar descargar el cuerpo entero en memoria
            try {
                await axios.head(url, {
                    headers: { 'User-Agent': DEFAULT_UA, ...headers },
                    timeout: timeoutMs,
                    maxRedirects: 3,
                    validateStatus: (s) => s >= 200 && s < 400
                });
                return true;
            } catch (headErr) {
                const status = headErr.response?.status;
                if (status === 404 || status === 410 || status === 502) return false;
                if (status !== 405 && status !== 403 && status !== 400) return true;
                // Fallback ligero por stream (aborta al recibir encabezados sin bajar el video)
                const streamRes = await axios.get(url, {
                    headers: { 'User-Agent': DEFAULT_UA, Range: 'bytes=0-1023', ...headers },
                    timeout: timeoutMs,
                    maxRedirects: 3,
                    responseType: 'stream',
                    validateStatus: (s) => s >= 200 && s < 400
                });
                if (streamRes.data && typeof streamRes.data.destroy === 'function') {
                    streamRes.data.destroy();
                }
                return true;
            }
        }

        const res = await axios.get(url, {
            headers: {
                'User-Agent': DEFAULT_UA,
                ...headers
            },
            timeout: timeoutMs,
            maxRedirects: 3,
            responseType: 'text',
            validateStatus: (s) => s >= 200 && s < 400
        });

        const text = typeof res.data === 'string' ? res.data : '';

        // Descartar páginas de error HTML camufladas con código HTTP 200
        if (text.includes('<html') || text.includes('<!DOCTYPE') || text.includes('DMCA') || text.includes('File deleted') || text.includes('not found')) {
            return false;
        }

        // Un archivo m3u8 legítimo siempre debe contener la directiva #EXT
        if (isM3u8 && !text.includes('#EXT')) {
            return false;
        }

        if (isM3u8 && text) {
            const finalUrl = res.request?.res?.responseUrl || url;
            setBoundedCache(m3u8Cache, url, { text, finalUrl });
            const q = parseQualityFromM3u8(text);
            if (q) setBoundedCache(pathQualityCache, getPathKey(url), q);
        }

        return true;
    } catch (err) {
        if (err.response && (err.response.status === 404 || err.response.status === 410 || err.response.status === 502)) {
            return false;
        }
        // Si hay un timeout de datacenter o el CDN bloquea GETs directos, permitir que el cliente lo intente
        return true;
    }
}

/**
 * Lista negra de servidores cuyos tokens HLS se enlazan criptográficamente
 * a la IP que los solicitó (Datacenter de Render != IP de la TV/teléfono del usuario).
 * Bloquean o cortan el audio al reproducirse desde otra IP.
 */
const IP_LOCKED_DOMAINS = [
    'luluvdo',
    'lulustream',
    'doodstream',
    'dood.',
    'nupload.my',
    'ibra.lat',
    'careercoachingtips',
    'zilla-networks',
    'superplayer',
    'supercdn',
    'dr0pstream',
    'dropcdn',
    'dropload'
];

function isIpLockedServer(url) {
    if (!url || typeof url !== 'string') return false;
    const lower = url.toLowerCase();
    return IP_LOCKED_DOMAINS.some(domain => lower.includes(domain));
}

const STREAM_RELAY_HOST_RE = /(?:playnixes|vibuxer|peytonepre|smoothpre|morencius)\.com\/stream\//i;

function isStreamRelayLockedUrl(url) {
    return Boolean(url && typeof url === 'string' && STREAM_RELAY_HOST_RE.test(url));
}

function encodeHlsRelayToken(url, headers = {}) {
    if (!isStreamRelayLockedUrl(url)) return null;
    try {
        const payload = { u: url };
        if (headers && typeof headers.Referer === 'string') payload.r = headers.Referer;
        if (headers && typeof headers.Origin === 'string') payload.o = headers.Origin;
        return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    } catch (_) {
        return null;
    }
}

function decodeHlsRelayToken(token) {
    if (!token || typeof token !== 'string' || token.length > 1500) return null;
    try {
        const parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
        if (!parsed || typeof parsed.u !== 'string' || !/^https?:\/\//i.test(parsed.u)) return null;
        if (!isStreamRelayLockedUrl(parsed.u)) return null;
        const headers = { 'User-Agent': DEFAULT_UA };
        if (typeof parsed.r === 'string' && /^https?:\/\//i.test(parsed.r)) headers.Referer = parsed.r;
        if (typeof parsed.o === 'string' && /^https?:\/\//i.test(parsed.o)) headers.Origin = parsed.o;
        return { url: parsed.u, headers };
    } catch (_) {
        return null;
    }
}

function saveHlsRelayPlaylist(m3u8Text) {
    if (!m3u8Text || typeof m3u8Text !== 'string') return null;
    if (hlsRelayStore.size >= 300) {
        const oldestKey = hlsRelayStore.keys().next().value;
        if (oldestKey !== undefined) hlsRelayStore.delete(oldestKey);
    }
    const id = crypto.createHash('sha1').update(m3u8Text).digest('hex').slice(0, 20);
    hlsRelayStore.set(id, { text: m3u8Text, expiresAt: Date.now() + HLS_RELAY_TTL_MS });
    return id;
}

function getHlsRelayPlaylist(id) {
    if (!id || typeof id !== 'string') return null;
    const entry = hlsRelayStore.get(id);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        hlsRelayStore.delete(id);
        return null;
    }
    return entry.text;
}

/**
 * Fetches a leaf HLS variant playlist on the server, ensures segments point to unlocked tiktokcdn.com
 * (rewriting any relative segment URLs if needed), and stores it in hlsRelayStore.
 */
async function fetchLeafTiktokPlaylist(variantUrl, headers = {}, timeoutMs = 2400) {
    if (!variantUrl || typeof variantUrl !== 'string') return null;
    try {
        let text = null;
        let finalUrl = variantUrl;
        const cached = getValidCache(m3u8Cache, variantUrl);
        if (cached) {
            text = typeof cached === 'string' ? cached : cached.text;
            finalUrl = typeof cached === 'string' ? variantUrl : (cached.finalUrl || variantUrl);
        } else {
            const res = await axios.get(variantUrl, {
                headers: { 'User-Agent': DEFAULT_UA, ...headers },
                timeout: timeoutMs,
                maxRedirects: 3,
                responseType: 'text',
                validateStatus: (s) => s >= 200 && s < 400
            });
            text = typeof res.data === 'string' ? res.data : '';
            finalUrl = res.request?.res?.responseUrl || variantUrl;
        }

        if (!text.includes('#EXT') || !text.includes('tiktokcdn.com')) return null;

        const normalizedLines = text.split(/\r?\n/).map((rawLine) => {
            const line = rawLine.trim();
            if (!line || line.startsWith('#') || /^https?:\/\//i.test(line)) return rawLine;
            try {
                return new URL(line, finalUrl).href;
            } catch (_) {
                return rawLine;
            }
        });
        const normalizedText = normalizedLines.join('\n');
        const id = saveHlsRelayPlaylist(normalizedText);
        return id ? { id, text: normalizedText } : null;
    } catch (_) {
        return null;
    }
}

module.exports = {
    isStreamAlive,
    isIpLockedServer,
    inspectHlsMaster,
    parseHlsMasterInfo,
    detectHlsQuality,
    parseQualityFromM3u8,
    classifyResolution,
    isStreamRelayLockedUrl,
    encodeHlsRelayToken,
    decodeHlsRelayToken,
    saveHlsRelayPlaylist,
    getHlsRelayPlaylist,
    fetchLeafTiktokPlaylist
};
