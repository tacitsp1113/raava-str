const axios = require('axios');
const cheerio = require('cheerio');
const { resolveDropload } = require('../extractors/dropload');
const { isStreamAlive } = require('../extractors/validator');

const EMBED_HOST = 'https://playlatinsrc.co';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Memoria caché para evitar saturar el endpoint (TTL: 2 horas)
const cache = new Map();
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;

function getCached(key) {
  const item = cache.get(key);
  if (!item) return null;
  if (Date.now() > item.expiresAt) {
    cache.delete(key);
    return null;
  }
  return item.data;
}

function setCached(key, data) {
  if (cache.size > 500) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

/**
 * Obtiene las fuentes de video desde PlayLatinSRC por IMDb ID o TMDB ID
 * @param {string} type - 'movie' o 'series'
 * @param {string} imdbId - ej. 'tt18259538'
 * @param {number|null} season - número de temporada (o null)
 * @param {number|null} episode - número de episodio (o null)
 */
async function getPlayLatinSources(type, imdbId, season = null, episode = null) {
  if (!imdbId) return [];

  const isSeries = type === 'series' && season !== null && episode !== null;
  const cacheKey = `${imdbId}_${isSeries ? `s${season}e${episode}` : 'movie'}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  try {
    // 1. Obtener página del embed para extraer el token firmado
    const embedPageUrl = isSeries
      ? `${EMBED_HOST}/tv/${imdbId}/${season}/${episode}?lang=latino`
      : `${EMBED_HOST}/movie/${imdbId}?lang=latino`;

    const pageRes = await axios.get(embedPageUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': 'https://repelishd.hair/'
      },
      timeout: 6000
    });

    const html = pageRes.data;
    if (typeof html !== 'string') return [];

    // Extraer token del script inline
    // token: "bW92aWV8dHQzMjU1ODcwNXwwfDB8MTc5NjAxOTQ0MA.0cfb..."
    const tokenMatch = html.match(/token\s*:\s*["']([^"']+)["']/i);
    if (!tokenMatch || !tokenMatch[1]) {
      return [];
    }

    const token = tokenMatch[1];

    // 2. Llamar al endpoint /api/embed-links
    const payload = isSeries
      ? { type: 'tv', id: imdbId, season: Number(season), episode: Number(episode), token }
      : { type: 'movie', id: imdbId, token };

    const apiRes = await axios.post(`${EMBED_HOST}/api/embed-links`, payload, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': embedPageUrl,
        'Origin': EMBED_HOST,
        'Content-Type': 'application/json'
      },
      timeout: 6000
    });

    if (apiRes.data && apiRes.data.ok && Array.isArray(apiRes.data.sources)) {
      setCached(cacheKey, apiRes.data.sources);
      return apiRes.data.sources;
    }

    return [];
  } catch (err) {
    return [];
  }
}

/**
 * Proveedor RepelisHD (PlayLatinSRC)
 */
async function getStreams(type, id, extra = {}) {
  const streams = [];
  const isSeries = type === 'series';

  let imdbId = null;
  let season = null;
  let episode = null;

  // Extraer imdbId y temporada/episodio
  if (typeof id === 'string' && id.startsWith('tt')) {
    const parts = id.split(':');
    imdbId = parts[0];
    if (isSeries && parts.length >= 3) {
      season = parseInt(parts[1], 10);
      episode = parseInt(parts[2], 10);
    }
  } else if (extra.imdbId) {
    imdbId = extra.imdbId;
    season = extra.season || null;
    episode = extra.episode || null;
  }

  if (!imdbId) return [];

  const rawSources = await getPlayLatinSources(type, imdbId, season, episode);
  if (!rawSources || rawSources.length === 0) return [];

  // Filtrar servidores compatibles (Dropload es el más estable y rápido)
  for (const src of rawSources) {
    if (!src.url) continue;

    const serverName = (src.name || '').toLowerCase();
    const versionLang = (src.version || 'latino').toLowerCase();
    const langLabel = versionLang.includes('lat') ? 'Latino' : versionLang.includes('cast') ? 'Castellano' : 'Subtitulado';

    // Resolver Dropload
    if (serverName.includes('dropload') || src.url.includes('dr0pstream') || src.url.includes('dropload')) {
      try {
        const resolved = await resolveDropload(src.url);
        if (resolved && resolved.url) {
          const isAlive = await isStreamAlive(resolved.url, resolved.headers);
          if (isAlive) {
            const cleanLang = langLabel === 'Latino' ? '🇲🇽 Español Latino' : (langLabel === 'Castellano' ? '🇪🇸 Castellano' : '🌐 Subtitulado');
            streams.push({
              provider: 'repelishd',
              server: 'Dropload',
              serverTier: 2,
              isDirect: true,
              qualityKey: '1080p',
              seeders: 999,
              name: 'TACIT STR · WEB',
              title: `🎬 1080P · H.264 · SDR · Dropload\n${cleanLang}\n⚡ RepelisHD`,
              url: resolved.url,
              headers: (resolved.headers && Object.keys(resolved.headers).length > 0) ? resolved.headers : undefined,
              behaviorHints: {
                notWebReady: false,
                proxyHeaders: {
                  request: resolved.headers
                }
              }
            });
          }
        }
      } catch (_) {}
    }
  }

  return streams;
}

module.exports = {
  getStreams
};
