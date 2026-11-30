const axios = require('axios');
const cheerio = require('cheerio');
const { cleanTitle } = require('../tmdb');
const { rankCandidates, extractSearchQueries } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveUfoload } = require('../extractors/ufoload');
const { isStreamAlive } = require('../extractors/validator');

const BASE_URL = 'https://repelishd.legal';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Memoria caché para evitar saturar el buscador (TTL: 2 horas)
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
 * Busca títulos en RepelisHD.legal vía el buscador interno de DLE
 */
async function searchRepelisHD(query) {
  if (!query || typeof query !== 'string') return [];
  const cacheKey = `search_${query.toLowerCase().trim()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  try {
    const url = `${BASE_URL}/index.php?do=search&subaction=search&story=${encodeURIComponent(query)}`;
    const res = await axios.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': `${BASE_URL}/`
      },
      timeout: 6000
    });

    const $ = cheerio.load(res.data);
    const results = [];
    const seen = new Set();

    $('a').each((_, el) => {
      const $el = $(el);
      const href = $el.attr('href') || '';
      if (!href.includes('-repelishd') || seen.has(href)) return;
      seen.add(href);

      const fullUrl = href.startsWith('http') ? href : `${BASE_URL}${href}`;
      let rawTitle = $el.attr('title') || $el.find('h2, h3, .title').text() || $el.text();
      rawTitle = rawTitle.replace(/\s+/g, ' ').trim();

      // Extraer año del slug (ej. -2008-repelishd) o del texto
      const yearMatch = href.match(/-(\d{4})-repelishd/i) || rawTitle.match(/\b(19\d\d|20\d\d)\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

      // Limpiar título de sufijos comunes
      let cleanT = rawTitle
        .replace(/\s*\(?(?:19\d\d|20\d\d)\)?.*$/i, '')
        .replace(/-?\s*repelishd.*$/i, '')
        .replace(/\b(?:1-temporada|temporada|episodio).*$/i, '')
        .trim();

      if (!cleanT) {
        const slugMatch = href.match(/\/\d+-([a-z0-9\-]+)-repelishd/i);
        if (slugMatch) {
          cleanT = slugMatch[1].replace(/-/g, ' ').replace(/\b\d{4}\b/, '').trim();
        }
      }

      results.push({
        title: cleanT,
        rawTitle,
        href: fullUrl,
        year,
        isSeries: href.includes('-temporada-')
      });
    });

    setCached(cacheKey, results);
    return results;
  } catch (err) {
    return [];
  }
}

/**
 * Extrae streams de una película en RepelisHD.legal
 */
async function extractMovieStreams(pageUrl) {
  try {
    const res = await axios.get(pageUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': `${BASE_URL}/`
      },
      timeout: 6000
    });

    const html = res.data;
    if (typeof html !== 'string') return [];

    const streams = [];
    const $ = cheerio.load(html);

    // Buscar todos los botones de reproductor (Ufoload / Andromedans)
    const candidates = [];
    $('[data-url]').each((_, el) => {
      const $el = $(el);
      const dataUrl = $el.attr('data-url') || '';
      if (!dataUrl) return;

      const containerText = $el.closest('li, div').text().toLowerCase();
      let language = 'latino';
      if (containerText.includes('castellano') || containerText.includes('españa') || containerText.includes('espanol')) {
        language = 'castellano';
      } else if (containerText.includes('subtitul') || containerText.includes('vose') || containerText.includes('ingles')) {
        language = 'subtitulado';
      }

      candidates.push({ url: dataUrl, language });
    });

    // Si no encontró por data-url, buscar iframes directos
    $('iframe[src*="andromedans"]').each((_, el) => {
      const src = $(el).attr('src');
      if (src) candidates.push({ url: src, language: 'latino' });
    });

    for (const cand of candidates) {
      if (!cand.url.includes('andromedans')) continue;

      const resolved = await resolveUfoload(cand.url, pageUrl);
      if (resolved && resolved.url) {
        const isAlive = await isStreamAlive(resolved.url, resolved.headers);
        if (isAlive) {
          const s = buildStreamObject({
            provider: 'repelishd',
            serverName: 'Ufoload 🐢',
            serverTier: 2,
            url: resolved.url,
            quality: resolved.quality || '1080p',
            language: cand.language,
            headers: resolved.headers
          });
          streams.push(s);
        }
      }
    }

    return streams;
  } catch (err) {
    return [];
  }
}

/**
 * Extrae streams de un episodio de serie en RepelisHD.legal
 */
async function extractSeriesStreams(baseSeriesUrl, targetSeason, targetEpisode) {
  try {
    const sNum = parseInt(targetSeason, 10);
    const epNum = parseInt(targetEpisode, 10);

    // 1. Obtener la página base para buscar el enlace del episodio o construir el slug
    const baseRes = await axios.get(baseSeriesUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': `${BASE_URL}/`
      },
      timeout: 6000
    });

    const $ = cheerio.load(baseRes.data);
    let targetEpUrl = null;

    $('a[href*="-temporada-"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const epMatch = href.match(/-(?:(\d+)-)?temporada-(\d+)-episodio/i);
      if (epMatch) {
        const parsedEp = parseInt(epMatch[2], 10);
        const parsedSeason = epMatch[1] ? parseInt(epMatch[1], 10) : 1;
        if (parsedSeason === sNum && parsedEp === epNum) {
          targetEpUrl = href.startsWith('http') ? href : `${BASE_URL}${href}`;
        }
      }
    });

    // Si no está en los <a> del menú, construir slug canónico de DLE
    if (!targetEpUrl) {
      const slugBase = baseSeriesUrl.replace(/-(\d+-)?temporada-\d+-episodio.*$/i, '');
      targetEpUrl = `${slugBase}-${sNum}-temporada-${epNum}-episodio`;
    }

    // 2. Cargar página del episodio específico
    const epRes = await axios.get(targetEpUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': `${BASE_URL}/`
      },
      timeout: 6000
    });

    const epHtml = epRes.data;
    if (typeof epHtml !== 'string') return [];

    const streams = [];

    // 3. Extraer var playlist_lang = {...};
    const plMatch = epHtml.match(/var\s+playlist_lang\s*=\s*({[\s\S]*?});/);
    if (plMatch) {
      try {
        const pl = JSON.parse(plMatch[1]);
        const links = pl.links || {};

        for (const [langKey, embedId] of Object.entries(links)) {
          if (!embedId) continue;

          let language = 'latino';
          if (langKey.includes('espanol') || langKey.includes('cast')) {
            language = 'castellano';
          } else if (langKey.includes('sub')) {
            language = 'subtitulado';
          }

          const resolved = await resolveUfoload(embedId, targetEpUrl);
          if (resolved && resolved.url) {
            const isAlive = await isStreamAlive(resolved.url, resolved.headers);
            if (isAlive) {
              const s = buildStreamObject({
                provider: 'repelishd',
                serverName: 'Ufoload 🐢',
                serverTier: 2,
                url: resolved.url,
                quality: resolved.quality || '1080p',
                language,
                season: sNum,
                episode: epNum,
                headers: resolved.headers
              });
              streams.push(s);
            }
          }
        }
      } catch (_) {}
    }

    return streams;
  } catch (err) {
    return [];
  }
}

/**
 * Proveedor principal RepelisHD (RepelisHD.legal + Extractor UFOLOAD)
 * Soporta ambas firmas:
 *  - (media, season, episode, config)
 *  - (type, id, extra)
 */
async function getStreams(arg1, arg2, arg3 = null, arg4 = {}) {
  let media = null;
  let season = null;
  let episode = null;

  if (typeof arg1 === 'object' && arg1 !== null && (arg1.title || arg1.cleanTitle)) {
    media = arg1;
    season = arg2 || null;
    episode = arg3 || null;
  } else {
    // Modo clásico: (type, id, extra)
    const type = arg1;
    const id = arg2;
    const extra = typeof arg3 === 'object' && arg3 !== null ? arg3 : {};
    season = extra.season || null;
    episode = extra.episode || null;

    if (extra.media) {
      media = extra.media;
    } else {
      let imdbId = null;
      if (typeof id === 'string' && id.startsWith('tt')) {
        imdbId = id.split(':')[0];
      } else if (extra.imdbId) {
        imdbId = extra.imdbId;
      }
      media = {
        title: extra.title || id,
        imdbId,
        year: extra.year || null
      };
    }
  }

  if (!media || !media.title) return [];

  const isSeries = Boolean(season && episode);
  const cacheKey = `${media.imdbId || media.title}_${isSeries ? `s${season}e${episode}` : 'movie'}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const queries = extractSearchQueries(media);
  let searchResults = [];

  for (const q of queries) {
    searchResults = await searchRepelisHD(q);
    if (searchResults.length > 0) break;
  }

  if (searchResults.length === 0) return [];

  const ranked = rankCandidates(searchResults, media, isSeries);
  if (ranked.length === 0) return [];

  const matched = ranked[0];
  if (!matched || !matched.href) return [];

  let streams = [];
  if (isSeries) {
    streams = await extractSeriesStreams(matched.href, season, episode);
  } else {
    streams = await extractMovieStreams(matched.href);
  }

  if (streams.length > 0) {
    setCached(cacheKey, streams);
  }

  return streams;
}

module.exports = {
  getStreams
};
