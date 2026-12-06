const axios = require('axios');
const { rankCandidates, searchAndMatch } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveVimeos } = require('../extractors/vimeos');
const { resolveVoe, isVoeServerUrl } = require('../extractors/voe');
const { isStreamAlive } = require('../extractors/validator');

const API_BASE = 'https://hackstore2.com/api/rest';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Referer': 'https://hackstore2.com/',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'es-MX,es-ES;q=0.9,es;q=0.8,en;q=0.7'
};

// In-memory cache con TTL de 15 minutos para evitar baneos de IP y peticiones duplicadas
const apiCache = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000;

function getCached(key) {
  const item = apiCache.get(key);
  if (!item) return null;
  if (Date.now() > item.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  return item.data;
}

function setCached(key, data) {
  if (apiCache.size > 500) {
    const oldest = apiCache.keys().next().value;
    apiCache.delete(oldest);
  }
  apiCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

async function searchPostsByQuery(query, postType = 'movies') {
  if (!query) return [];
  const cacheKey = `search_${postType}_${query.toLowerCase().trim()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  try {
    const url = `${API_BASE}/search?post_type=${postType}&query=${encodeURIComponent(query)}`;
    const res = await axios.get(url, { headers: HEADERS, timeout: 5000 });
    const raw = res.data?.data;
    const items = (raw && Array.isArray(raw.posts)) ? raw.posts : (Array.isArray(raw) ? raw : []);
    const result = Array.isArray(items) ? items : [];
    setCached(cacheKey, result);
    return result;
  } catch (err) {
    return [];
  }
}

async function getPlayers(postId) {
  if (!postId) return [];
  const cacheKey = `player_${postId}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  try {
    const url = `${API_BASE}/player?post_id=${postId}`;
    const res = await axios.get(url, { headers: HEADERS, timeout: 4000 });
    const raw = res.data?.data;
    const items = (raw && Array.isArray(raw.posts)) ? raw.posts : raw;
    const result = Array.isArray(items) ? items : [];
    setCached(cacheKey, result);
    return result;
  } catch (err) {
    return [];
  }
}

async function getEpisodes(showId) {
  if (!showId) return [];
  const cacheKey = `episodes_${showId}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  try {
    const url = `${API_BASE}/episodes?post_id=${showId}`;
    const res = await axios.get(url, { headers: HEADERS, timeout: 5000 });
    const raw = res.data?.data;
    const items = (raw && Array.isArray(raw.posts)) ? raw.posts : (Array.isArray(raw) ? raw : []);
    const result = Array.isArray(items) ? items : [];
    setCached(cacheKey, result);
    return result;
  } catch (err) {
    return [];
  }
}

async function resolveDirectPlayer(player, media = null, season = null, episode = null) {
  if (!player || !player.url) return null;

  let resolved = null;
  let serverName = player.server || 'Directo';

  if (/vimeos/i.test(player.url) || /vimeos/i.test(player.server)) {
    resolved = await resolveVimeos(player.url, 'https://hackstore2.com/');
    serverName = 'Vimeos';
  } else if (isVoeServerUrl(player.url) || /voe/i.test(player.server)) {
    resolved = await resolveVoe(player.url, 'https://hackstore2.com/');
    serverName = 'VOE';
  } else if (/goodstream/i.test(player.url)) {
    resolved = { url: player.url, quality: '1080p', headers: HEADERS };
    serverName = 'GoodStream';
  }

  if (!resolved || !resolved.url) return null;

  const isAlive = await isStreamAlive(resolved.url, resolved.headers);
  if (!isAlive) return null;

  return buildStreamObject({
    provider: 'hackstore',
    serverName,
    url: resolved.url,
    quality: player.quality || resolved.quality || '1080p',
    language: 'latino',
    season,
    episode,
    headers: resolved.headers,
    subtitles: resolved.subtitles
  });
}

function toSlug(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

async function resolveByDirectSlug(media, isSeries, season, episode) {
  const bases = [...new Set([toSlug(media.title), toSlug(media.originalTitle)].filter(Boolean))];
  if (bases.length === 0) return null;

  const slugs = [];
  for (const base of bases) {
    if (isSeries) {
      const cleanBase = media.year ? base.replace(new RegExp(`-${media.year}$`), '') : base;
      slugs.push(`${cleanBase}-temporada-${season}-episodio-${episode}`);
    } else {
      if (media.year && !base.endsWith(`-${media.year}`)) {
        slugs.push(`${base}-${media.year}`);
      }
      slugs.push(base);
    }
  }

  for (const postName of [...new Set(slugs)].slice(0, 3)) {
    try {
      const postType = isSeries ? 'episodes' : 'movies';
      const url = `${API_BASE}/single?post_name=${encodeURIComponent(postName)}&post_type=${postType}`;
      const res = await axios.get(url, { headers: HEADERS, timeout: 4500 });
      const data = res.data?.data;
      if (!data || res.data?.error) continue;

      if (isSeries) {
        const epId = data.episode?._id || data._id;
        if (epId) return epId;
      } else if (data._id) {
        const validated = rankCandidates([data], media, false);
        if (validated.length > 0) return data._id;
      }
    } catch (_) {}
  }

  return null;
}

async function getHackstoreStreams(media, season = null, episode = null, config = {}) {
  const isSeries = Boolean(season && episode);

  try {
    let targetId = null;
    const ranked = await searchAndMatch(media, isSeries, async (q) => {
      if (isSeries) {
        const [tvPosts, animePosts] = await Promise.all([
          searchPostsByQuery(q, 'tvshows'),
          searchPostsByQuery(q, 'animes')
        ]);
        return [...tvPosts, ...animePosts];
      }
      return await searchPostsByQuery(q, 'movies');
    });

    const matched = ranked[0];
    if (matched && matched._id) {
      targetId = matched._id;
      if (isSeries) {
        const episodes = await getEpisodes(matched._id);
        const matchedEp = episodes.find(
          (e) => parseInt(e.season_number, 10) === parseInt(season, 10) && parseInt(e.episode_number, 10) === parseInt(episode, 10)
        );
        targetId = matchedEp?._id || null;
      }
    }

    // Respaldo por slug directo cuando el buscador de Hackstore devuelve vacío o irrelevante
    if (!targetId) {
      targetId = await resolveByDirectSlug(media, isSeries, season, episode);
    }
    if (!targetId) return [];

    const players = await getPlayers(targetId);
    if (!Array.isArray(players) || players.length === 0) return [];

    const directItems = await Promise.all(players.map((p) => resolveDirectPlayer(p, media, season, episode)));
    return directItems.filter(Boolean);
  } catch (err) {
    console.error('[TACIT Error Hackstore]:', err.message);
    return [];
  }
}

module.exports = {
  getHackstoreStreams
};
