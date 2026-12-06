const axios = require('axios');
const { resolveVimeos } = require('../extractors/vimeos');
const { isStreamAlive } = require('../extractors/validator');

const PLAYER_BASE = 'https://player.serieslan.live';
const SITE_BASE = 'https://serieslan.live';
const TMDB_KEY = process.env.TMDB_KEY || '15d2ea6d0dc1d476efbca3eba2b9bbfb';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

async function resolveNumericTmdbId(tmdbId, mediaType) {
  const id = String(tmdbId || '').trim();
  if (!id) return null;
  if (!/^tt\d+$/.test(id)) return id;
  const endpoint = mediaType === 'movie' ? 'movie_results' : 'tv_results';
  try {
    const res = await axios.get(`https://api.themoviedb.org/3/find/${id}?api_key=${TMDB_KEY}&external_source=imdb_id&language=es-MX`, { timeout: 5000 });
    const list = res.data && res.data[endpoint];
    return Array.isArray(list) && list[0] ? String(list[0].id) : null;
  } catch (_) {
    return null;
  }
}

/**
 * Obtiene streams en Latino (Vimeos 1080p) consultando player.serieslan.live por TMDB ID.
 */
async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const id = await resolveNumericTmdbId(tmdbId, mediaType);
    if (!id) return [];

    const isMovie = mediaType === 'movie';
    const s = parseInt(season, 10) || 1;
    const e = parseInt(episode, 10) || 1;
    const playerUrl = isMovie
      ? `${PLAYER_BASE}/e/movie/${encodeURIComponent(id)}`
      : `${PLAYER_BASE}/e/tv/${encodeURIComponent(id)}/${s}/${e}`;

    const res = await axios.get(playerUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': `${SITE_BASE}/`
      },
      timeout: 6000
    });
    const html = typeof res.data === 'string' ? res.data : '';
    const vimeosMatch = html.match(/https?:\/\/vimeos\.net\/embed-[a-z0-9]+\.html/i);
    if (!vimeosMatch) return [];

    const resolved = await resolveVimeos(vimeosMatch[0], `${PLAYER_BASE}/`);
    if (!resolved || !resolved.url) return [];

    const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 2000);
    if (!alive) return [];

    return [{
      name: 'SeriesLan (Vimeos)',
      title: `🎬 ${String(resolved.quality || '1080p').toUpperCase()} · Vimeos\n🇲🇽 Español Latino\n⚡ SeriesLan`,
      url: resolved.url,
      quality: resolved.quality || '1080p',
      language: 'latino',
      headers: resolved.headers,
      subtitles: resolved.subtitles || []
    }];
  } catch (_) {
    return [];
  }
}

module.exports = {
  getStreams
};
