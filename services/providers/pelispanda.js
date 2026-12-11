const axios = require('axios');
const { getRichTmdbDetails } = require('../anime_helper');
const { resolveEmbed } = require('../extractors');
const { buildStreamObject } = require('../formatter');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const PANDADOMAIN = 'https://pelispanda.org';
const REFERER = 'https://pelispanda.org/';

async function fetchJson(url, timeout = 5500) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': UA, Referer: REFERER },
      timeout
    });
    return res.data && typeof res.data === 'object' ? res.data : null;
  } catch (_) {
    return null;
  }
}

async function getMediaEmbeds(tmdbId, searchTitle, mediaType, season, episode) {
  const cleanQuery = String(searchTitle || '').split(' ').slice(0, 3).join(' ');
  const searchUrl = `${PANDADOMAIN}/wp-json/wpreact/v1/search?query=${encodeURIComponent(cleanQuery)}`;
  const searchData = await fetchJson(searchUrl);

  const targetType = mediaType === 'movie' ? 'pelicula' : 'serie';
  const endpointType = mediaType === 'movie' ? 'movie' : 'serie';
  const results = Array.isArray(searchData?.results) ? searchData.results : [];

  let match = results.find((r) => String(r.tmdb_id) === String(tmdbId) && r.type === targetType);

  if (!match && searchTitle) {
    const directSlug = String(searchTitle)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    if (directSlug) {
      const directCheck = await fetchJson(`${PANDADOMAIN}/wp-json/wpreact/v1/${endpointType}/${directSlug}/related`);
      if (directCheck?.embeds?.length) {
        if (mediaType === 'movie') {
          return directCheck.embeds;
        }
        return directCheck.embeds.filter((e) => Number(e.season) === Number(season) && Number(e.episode) === Number(episode));
      }
    }
  }

  if (!match && searchTitle) {
    const sTitle = String(searchTitle).toLowerCase().trim();
    match = results.find((r) => {
      if (r.type !== targetType) return false;
      const rTitle = String(r.title || '').toLowerCase().trim();
      return rTitle === sTitle || rTitle.includes(sTitle) || sTitle.includes(rTitle);
    });
  }

  if (!match || !match.slug) return [];

  const playersData = await fetchJson(`${PANDADOMAIN}/wp-json/wpreact/v1/${endpointType}/${match.slug}/related`);
  const embeds = Array.isArray(playersData?.embeds) ? playersData.embeds : [];
  if (mediaType === 'movie') return embeds;
  return embeds.filter((e) => Number(e.season) === Number(season) && Number(e.episode) === Number(episode));
}

async function getStreamsSingle(tmdbId, mediaType, season, episode, title) {
  let searchTitle = title;
  let effectiveTmdbId = tmdbId;
  if (!searchTitle || searchTitle === String(tmdbId)) {
    const details = await getRichTmdbDetails(tmdbId, mediaType);
    if (!details) return [];
    searchTitle = details.titulo || details.ingles;
    effectiveTmdbId = details.id || tmdbId;
  }
  if (!searchTitle) return [];

  const embeds = await getMediaEmbeds(effectiveTmdbId, searchTitle, mediaType, season, episode);
  if (!embeds.length) return [];

  const filtered = embeds.filter((player) => {
    if (!player?.url) return false;
    const lang = String(player.lang || 'Latino').toLowerCase();
    return !lang.includes('sub') && !lang.includes('vose') && !lang.includes('espana');
  });

  const resolvedList = await Promise.all(
    filtered.slice(0, 8).map(async (player) => {
      const resolved = await resolveEmbed(player.url, { referer: REFERER, timeoutMs: 7500 });
      if (!resolved || !resolved.url) return null;
      return buildStreamObject({
        provider: 'pelispanda',
        serverName: resolved.serverName,
        url: resolved.url,
        quality: resolved.quality || '720p',
        language: 'latino',
        season: mediaType === 'movie' ? null : season,
        episode: mediaType === 'movie' ? null : episode,
        headers: resolved.headers,
        serverTier: resolved.serverTier || 1,
        subtitles: resolved.subtitles || []
      });
    })
  );

  const seen = new Set();
  return resolvedList.filter((s) => s && !seen.has(s.url) && seen.add(s.url));
}

async function getStreams(tmdbId, mediaType, season, episode, title) {
  try {
    const rawId = String(tmdbId || '').trim();
    if (rawId === '295778' || rawId === 'tt40197357') {
      const oldSeason = season ? Number(season) + 9 : season;
      const [a, b] = await Promise.all([
        getStreamsSingle(tmdbId, mediaType, season, episode, title),
        getStreamsSingle('4556', mediaType, oldSeason, episode, title)
      ]);
      const seen = new Set();
      return [...a, ...b].filter((s) => s && !seen.has(s.url) && seen.add(s.url));
    }
    return await getStreamsSingle(tmdbId, mediaType, season, episode, title);
  } catch (_) {
    return [];
  }
}

module.exports = { getStreams };
