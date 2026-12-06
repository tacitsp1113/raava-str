const axios = require('axios');
const { getMediaDetails } = require('../tmdb');
const { resolveVoe } = require('../extractors/voe');
const { isStreamAlive, isIpLockedServer } = require('../extractors/validator');

const DEVIDEOSRC_BASE = 'https://devideosrc.co';
const HDFILME_BASE = 'https://hd-filme.today';
const TMDB_KEY = process.env.TMDB_KEY || '15d2ea6d0dc1d476efbca3eba2b9bbfb';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

async function resolveImdbId(tmdbId, mediaType) {
  const raw = String(tmdbId || '').trim();
  if (!raw) return null;
  if (/^tt\d+$/.test(raw)) return raw;
  const details = await getMediaDetails(mediaType === 'tv' ? 'series' : 'movie', raw);
  if (details && details.imdbId) return details.imdbId;
  try {
    const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
    const r = await axios.get(`https://api.themoviedb.org/3/${endpoint}/${raw}/external_ids?api_key=${TMDB_KEY}`, { timeout: 5000 });
    return (r.data && r.data.imdb_id) || null;
  } catch (_) {
    return null;
  }
}

/**
 * Obtiene estrenos en Alemán (GerDub) usando HD-Filme / DeVideoSRC filtrando servidores con IP-Lock.
 */
async function getStreams(tmdbId, mediaType) {
  if (mediaType !== 'movie') return [];
  try {
    const imdbId = await resolveImdbId(tmdbId, mediaType);
    if (!imdbId) return [];

    const playerUrl = `${DEVIDEOSRC_BASE}/custom/movie/${encodeURIComponent(imdbId)}`;
    const pageRes = await axios.get(playerUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': `${HDFILME_BASE}/`
      },
      timeout: 6500
    });
    const html = typeof pageRes.data === 'string' ? pageRes.data : '';
    const tokenMatch = html.match(/data-resolve-token="([^"]+)"/i);
    if (!tokenMatch || !tokenMatch[1]) return [];

    const resolveRes = await axios.post(`${DEVIDEOSRC_BASE}/api/resolve`, {
      type: 'movie',
      id: imdbId,
      season: 1,
      episode: 1,
      mode: 'custom',
      token: tokenMatch[1]
    }, {
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/json',
        'Referer': playerUrl,
        'Origin': DEVIDEOSRC_BASE
      },
      timeout: 6500
    });

    const sources = Array.isArray(resolveRes.data?.sources) ? resolveRes.data.sources : [];
    const out = [];

    for (const src of sources) {
      if (!src || !src.url || isIpLockedServer(src.url)) continue;
      const nameLower = String(src.name || '').toLowerCase();
      const urlLower = String(src.url || '').toLowerCase();

      // Solo resolver servidores sin IP-lock conocido ni bloqueo Cloudflare en el embed
      const isVoe = nameLower.includes('voe') || urlLower.includes('voe') || urlLower.includes('goofy-banana') || urlLower.includes('cloudwindow-route');
      if (!isVoe) continue;

      const resolved = await resolveVoe(src.url);
      if (!resolved || !resolved.url) continue;

      const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 2000);
      if (!alive) continue;

      out.push({
        name: 'HDFilme (VOE)',
        title: `🎬 ${String(resolved.quality || '1080p').toUpperCase()} · VOE\n🇩🇪 Deutsch\n⚡ HDFilme`,
        url: resolved.url,
        quality: resolved.quality || '1080p',
        language: 'deutsch',
        headers: resolved.headers
      });
      if (out.length >= 2) break;
    }

    return out;
  } catch (_) {
    return [];
  }
}

module.exports = {
  getStreams
};
