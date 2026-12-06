const axios = require('axios');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const M3U8_CACHE_TTL_MS = 45000;
const m3u8Cache = new Map();
const pathQualityCache = new Map();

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

/**
 * Extracts the highest video quality tier present in an HLS master/media playlist text.
 */
function parseQualityFromM3u8(m3u8Text) {
  if (!m3u8Text || typeof m3u8Text !== 'string' || !m3u8Text.includes('#EXT')) return null;

  let bestRank = 0;
  let bestQuality = null;
  const rankMap = { '360p': 1, '480p': 2, '720p': 3, '1080p': 4, '4k': 5 };

  for (const line of m3u8Text.split('\n')) {
    const match = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    if (!match) continue;
    const q = classifyResolution(parseInt(match[1], 10), parseInt(match[2], 10));
    const r = rankMap[q] || 0;
    if (r > bestRank) {
      bestRank = r;
      bestQuality = q;
    }
  }

  return bestQuality;
}

/**
 * Inspects an HLS playlist URL (reusing cached manifest when available) to detect true resolution.
 */
async function detectHlsQuality(url, headers = {}, timeoutMs = 1600) {
  if (!url || typeof url !== 'string' || !url.includes('.m3u8')) return null;

  const pathKey = getPathKey(url);
  const cachedQuality = getValidCache(pathQualityCache, pathKey);
  if (cachedQuality) return cachedQuality;

  const cachedText = getValidCache(m3u8Cache, url);
  if (cachedText) {
    const q = parseQualityFromM3u8(cachedText);
    if (q) setBoundedCache(pathQualityCache, pathKey, q);
    return q;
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
    if (!text.includes('#EXT')) return null;
    setBoundedCache(m3u8Cache, url, text);
    const q = parseQualityFromM3u8(text);
    if (q) setBoundedCache(pathQualityCache, pathKey, q);
    return q;
  } catch (_) {
    return null;
  }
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
      setBoundedCache(m3u8Cache, url, text);
      const q = parseQualityFromM3u8(text);
      if (q) setBoundedCache(pathQualityCache, getPathKey(url), q);
    }

    return true;
  } catch (err) {
    if (err.response && (err.response.status === 404 || err.response.status === 410)) {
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
  'dhtpre',
  'mivalyo',
  'dinisglows',
  'minochinos',
  'vibuxer',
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

module.exports = {
  isStreamAlive,
  isIpLockedServer,
  detectHlsQuality,
  parseQualityFromM3u8,
  classifyResolution
};
