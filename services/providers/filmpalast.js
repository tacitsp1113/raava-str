const axios = require('axios');
const cheerio = require('cheerio');
const { getMediaDetails } = require('../tmdb');
const { searchAndMatch, matchEpisode } = require('../matcher');
const { resolveVoe } = require('../extractors/voe');
const { isStreamAlive, isIpLockedServer } = require('../extractors/validator');

const BASE_URL = 'https://filmpalast.to';
const TMDB_KEY = process.env.TMDB_KEY || '15d2ea6d0dc1d476efbca3eba2b9bbfb';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

async function getGermanTitleMeta(tmdbId, mediaType) {
  const details = await getMediaDetails(mediaType === 'tv' ? 'series' : 'movie', String(tmdbId));
  if (!details) return null;
  try {
    const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
    const r = await axios.get(`https://api.themoviedb.org/3/${endpoint}/${details.tmdbId}?api_key=${TMDB_KEY}&language=de-DE`, { timeout: 5000 });
    const deTitle = r.data && (r.data.title || r.data.name);
    if (deTitle && deTitle.toLowerCase() !== (details.title || '').toLowerCase()) {
      return {
        ...details,
        title: deTitle,
        cleanTitle: deTitle.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
      };
    }
  } catch (_) {}
  return details;
}

async function searchFilmpalast(query, isSeries, season, episode) {
  if (!query) return [];
  try {
    const res = await axios.get(`${BASE_URL}/search/title/${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
      timeout: 6500
    });
    const $ = cheerio.load(typeof res.data === 'string' ? res.data : '');
    const results = [];
    const seen = new Set();

    $('article a[href*="/stream/"]').each((_, el) => {
      const rawHref = $(el).attr('href') || '';
      if (!rawHref) return;
      const href = rawHref.startsWith('//') ? `https:${rawHref}` : (rawHref.startsWith('http') ? rawHref : `${BASE_URL}${rawHref}`);
      if (seen.has(href)) return;

      const epTagMatch = href.match(/-s(\d{1,2})e(\d{1,3})\b/i);
      if (isSeries) {
        if (!epTagMatch) return;
        if (!matchEpisode('', href, season, episode)) return;
      } else if (epTagMatch) {
        return;
      }

      const rawTitle = ($(el).attr('title') || $(el).text() || '').replace(/\s+/g, ' ').trim();
      const yearMatch = rawTitle.match(/\*?\s*(19\d\d|20\d\d)\s*\*?/);
      const cleanRaw = rawTitle
        .replace(/\*?\s*(?:19\d\d|20\d\d)\s*\*?/g, ' ')
        .replace(/\bS\d{1,2}E\d{1,3}\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleanRaw) return;
      seen.add(href);
      results.push({
        title: cleanRaw,
        href,
        year: yearMatch ? parseInt(yearMatch[1], 10) : null,
        isSeries: Boolean(epTagMatch)
      });
    });

    return results;
  } catch (_) {
    return [];
  }
}

/**
 * Obtiene streams en Alemán (GerDub) desde Filmpalast.to evitando hosts con IP-Lock.
 */
async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const isSeries = mediaType === 'tv' || mediaType === 'series';
    const meta = await getGermanTitleMeta(tmdbId, isSeries ? 'tv' : 'movie');
    if (!meta || (!meta.title && !meta.originalTitle)) return [];

    const ranked = await searchAndMatch(meta, isSeries, (q) => searchFilmpalast(q, isSeries, season, episode));
    const chosen = ranked[0];
    if (!chosen || !chosen.href) return [];

    const pageRes = await axios.get(chosen.href, {
      headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
      timeout: 6500
    });
    const $ = cheerio.load(typeof pageRes.data === 'string' ? pageRes.data : '');

    const rawEmbeds = [];
    $('a.button.iconPlay[data-player-url], [data-player-url], a.button.iconPlay[href]').each((_, el) => {
      const u = ($(el).attr('data-player-url') || $(el).attr('href') || '').trim();
      if (u && u.startsWith('http') && !rawEmbeds.includes(u)) rawEmbeds.push(u);
    });

    const out = [];
    for (const embedUrl of rawEmbeds) {
      if (isIpLockedServer(embedUrl)) continue;
      const lower = embedUrl.toLowerCase();
      if (!lower.includes('voe.sx') && !lower.includes('voe-network') && !lower.includes('cloudwindow-route') && !lower.includes('goofy-banana')) {
        continue;
      }

      const resolved = await resolveVoe(embedUrl);
      if (!resolved || !resolved.url) continue;

      const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 2000);
      if (!alive) continue;

      out.push({
        name: 'Filmpalast (VOE)',
        title: `🎬 ${String(resolved.quality || '1080p').toUpperCase()} · VOE\n🇩🇪 Deutsch\n⚡ Filmpalast`,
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
