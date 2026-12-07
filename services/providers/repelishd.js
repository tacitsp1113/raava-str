const axios = require('axios');
const cheerio = require('cheerio');
const { searchAndMatch } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveUfoload } = require('../extractors/ufoload');
const { isStreamAlive } = require('../extractors/validator');

const BASE_URL = 'https://repelishd.legal';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Busca títulos en RepelisHD.legal vía el buscador interno de DLE
 */
async function searchRepelisHD(query) {
  if (!query || typeof query !== 'string') return [];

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
    const byHref = new Map();

    $('a').each((_, el) => {
      const $el = $(el);
      const href = $el.attr('href') || '';
      if (!href.includes('-repelishd')) return;

      const fullUrl = href.startsWith('http') ? href : `${BASE_URL}${href}`;
      let rawTitle = $el.attr('title') || $el.find('h2, h3, .title').text() || $el.text();
      rawTitle = rawTitle.replace(/\s+/g, ' ').trim();

      // Si hay múltiples <a> al mismo enlace (ej. imagen vacía y texto con título), priorizar el que sí trae título
      const existing = byHref.get(fullUrl);
      if (existing && existing.rawTitle && !rawTitle) return;
      if (existing && existing.rawTitle && rawTitle.length <= existing.rawTitle.length) return;

      // Extraer año del slug (-YYYY-repelishd) o entre paréntesis en rawTitle
      const parenYearMatch = rawTitle.match(/[\(\[]\s*(19\d\d|20\d\d)\s*[\)\]]/);
      const slugYearMatch = href.match(/-(\d{4})-repelishd/i);
      const year = parenYearMatch
        ? parseInt(parenYearMatch[1], 10)
        : (slugYearMatch ? parseInt(slugYearMatch[1], 10) : null);

      // Limpiar solo sufijos de sitio y años entre paréntesis (sin borrar números propios del título como 2049 o 2099)
      let cleanT = rawTitle
        .replace(/\s*[\(\[]\s*(?:19\d\d|20\d\d)\s*[\)\]].*$/i, '')
        .replace(/-?\s*repelishd.*$/i, '')
        .replace(/\b(?:\d+-)?temporada.*$/i, '')
        .trim();

      if (!cleanT) {
        const slugMatch = href.match(/\/\d+-([a-z0-9\-]+)-repelishd/i);
        if (slugMatch) {
          cleanT = slugMatch[1].replace(/-/g, ' ').trim();
        }
      }

      byHref.set(fullUrl, {
        title: cleanT,
        rawTitle,
        href: fullUrl,
        year,
        isSeries: href.includes('-temporada-')
      });
    });

    return Array.from(byHref.values());
  } catch (err) {
    return [];
  }
}

function parsePlaylistLangCandidates(html) {
  const out = [];
  const plMatch = String(html || '').match(/var\s+playlist_lang\s*=\s*(\{[\s\S]*?\});/);
  if (!plMatch) return out;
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
      out.push({ url: embedId, language });
    }
  } catch (_) {}
  return out;
}

async function resolveUfoloadCandidates(candidates, refererUrl, season = null, episode = null) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];
  const settled = await Promise.allSettled(candidates.map(async (cand) => {
    const rawUrl = String(cand.url || '').trim();
    if (!rawUrl) return null;
    if (rawUrl.startsWith('http') && !rawUrl.includes('andromedans')) return null;

    const resolved = await resolveUfoload(rawUrl, refererUrl);
    if (!resolved || !resolved.url) return null;

    const isAlive = await isStreamAlive(resolved.url, resolved.headers);
    if (!isAlive) return null;

    return buildStreamObject({
      provider: 'repelishd',
      serverName: 'Ufoload 🐢',
      serverTier: 2,
      url: resolved.url,
      quality: resolved.quality || '1080p',
      language: cand.language || 'latino',
      season,
      episode,
      headers: resolved.headers
    });
  }));

  return settled
    .filter(r => r.status === 'fulfilled' && r.value)
    .map(r => r.value);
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

    const $ = cheerio.load(html);

    // Buscar todos los botones de reproductor (Ufoload / Andromedans) y playlist_lang si aplica
    const candidates = [];
    const seen = new Set();

    $('[data-url]').each((_, el) => {
      const $el = $(el);
      const dataUrl = $el.attr('data-url') || '';
      if (!dataUrl || seen.has(dataUrl)) return;

      const containerText = $el.closest('li, div').text().toLowerCase();
      let language = 'latino';
      if (containerText.includes('castellano') || containerText.includes('españa') || containerText.includes('espanol')) {
        language = 'castellano';
      } else if (containerText.includes('subtitul') || containerText.includes('vose') || containerText.includes('ingles')) {
        language = 'subtitulado';
      }

      seen.add(dataUrl);
      candidates.push({ url: dataUrl, language });
    });

    // Si no encontró por data-url, buscar iframes directos o playlist_lang
    $('iframe[src*="andromedans"]').each((_, el) => {
      const src = $(el).attr('src');
      if (src && !seen.has(src)) {
        seen.add(src);
        candidates.push({ url: src, language: 'latino' });
      }
    });

    for (const plCand of parsePlaylistLangCandidates(html)) {
      if (!seen.has(plCand.url)) {
        seen.add(plCand.url);
        candidates.push(plCand);
      }
    }

    return await resolveUfoloadCandidates(candidates, pageUrl);
  } catch (err) {
    return [];
  }
}

/**
 * Extrae streams de un episodio de serie en RepelisHD.legal
 */
async function extractSeriesStreams(rankedCandidates, targetSeason, targetEpisode) {
  try {
    const sNum = parseInt(targetSeason, 10);
    const epNum = parseInt(targetEpisode, 10);
    const list = Array.isArray(rankedCandidates) ? rankedCandidates : [{ href: rankedCandidates }];
    const seasonMatch = list.find(c => c && c.href && new RegExp(`-${sNum}-temporada`, 'i').test(c.href));
    const baseSeriesUrl = (seasonMatch && seasonMatch.href) || (list[0] && list[0].href);
    if (!baseSeriesUrl) return [];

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

    const candidates = parsePlaylistLangCandidates(epHtml);
    return await resolveUfoloadCandidates(candidates, targetEpUrl, sNum, epNum);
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
  const ranked = await searchAndMatch(media, isSeries, searchRepelisHD);
  if (ranked.length === 0) return [];

  const matched = ranked[0];
  if (!matched || !matched.href) return [];

  if (isSeries) {
    return await extractSeriesStreams(ranked, season, episode);
  }
  const primary = await extractMovieStreams(matched.href);
  if (primary.length > 0) return primary;
  if (ranked[1] && ranked[1].href) {
    return await extractMovieStreams(ranked[1].href);
  }
  return [];
}

module.exports = {
  getStreams
};
