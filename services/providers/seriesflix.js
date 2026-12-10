const axios = require('axios');
const cheerio = require('cheerio');
const { matchEpisode, searchAndMatch } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveVoe, isVoeServerUrl } = require('../extractors/voe');
const { resolveVimeos } = require('../extractors/vimeos');
const { resolveStreamwish, resolveVidhide } = require('../extractors/vidhide');
const { isStreamAlive, isIpLockedServer } = require('../extractors/validator');

const BASES = ['https://seriesflixhd.cfd', 'https://seriesflixhd.pw', 'https://seriesflixhd.ink'];
const PELISFLIX_BASE = 'https://pelisflix.bio';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// In-memory cache con TTL de 15 minutos
const sfCache = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000;

function getCached(key) {
  const item = sfCache.get(key);
  if (!item) return null;
  if (Date.now() > item.expiresAt) {
    sfCache.delete(key);
    return null;
  }
  return item.data;
}

function setCached(key, data) {
  if (sfCache.size > 500) {
    const oldest = sfCache.keys().next().value;
    sfCache.delete(oldest);
  }
  sfCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

function audioDe(text) {
  if (!text) return '';
  const s = text.toLowerCase();
  if (/latino|\blat\b|latam|mexic|\bmx\b|419/.test(s)) return 'Latino';
  if (/castellano|espana|\bcast\b|\besp\b/.test(s)) return 'Castellano';
  if (/subtitulad|\bvose\b|\bsub\b|\bsubs\b|ingles|english/.test(s)) return 'Subtitulado';
  return '';
}

async function fetchHtml(url) {
  try {
    const res = await axios.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      },
      timeout: 4500,
      maxRedirects: 3
    });
    return typeof res.data === 'string' ? res.data : '';
  } catch (_) {
    return '';
  }
}

async function searchSeries(base, query) {
  if (!query) return [];
  const cacheKey = `sf_search_${query.toLowerCase().trim()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const html = await fetchHtml(`${base}/?s=${encodeURIComponent(query)}`);
  if (!html) return [];
  const $ = cheerio.load(html);
  const results = [];

  $('article').each((_, el) => {
    const linkEl = $(el).find('h2.Title a, a').first();
    const href = linkEl.attr('href');
    const title = $(el).find('h2.Title, .title').first().text().trim() || linkEl.text().trim();
    const yearText = $(el).find('.Year, .Date, span').text();
    const yearMatch = yearText.match(/\b(19\d\d|20\d\d)\b/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : null;
    if (href && title && (href.includes('/serie/') || href.includes('/series/'))) {
      results.push({
        title,
        href: href.startsWith('http') ? href : `${base}${href}`,
        year
      });
    }
  });

  if (results.length > 0) setCached(cacheKey, results);
  return results;
}

async function findEpisodeUrl(base, seriesUrl, season, episode) {
  const cacheKey = `sf_ep_${seriesUrl}_s${season}_e${episode}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  // 1. Atajo ultrarrápido: En SeriesFlix el slug del episodio es casi siempre `${slug}-${season}x${episode}/`
  const cleanHref = seriesUrl.replace(/\/+$/, '');
  const slug = cleanHref.split('/').pop();
  if (slug) {
    const directUrl = `${base}/episodio/${slug}-${season}x${episode}/`;
    try {
      const directHtml = await fetchHtml(directUrl);
      if (directHtml && (directHtml.includes('optns-bx') || directHtml.includes('VideoPlayer') || directHtml.includes('data-url'))) {
        const res = { url: directUrl, html: directHtml };
        setCached(cacheKey, res);
        return res;
      }
    } catch (_) {}
  }

  // 2. Fallback: Navegar por la página de la serie y de la temporada
  const html = await fetchHtml(seriesUrl);
  if (!html) return null;
  const $ = cheerio.load(html);

  let seasonUrl = null;
  $('a[href*="/temporada/"]').each((_, el) => {
    const href = $(el).attr('href');
    const text = $(el).text();
    const sMatch = text.match(/Temporada\s*(\d+)/i) || (href && href.match(/-(\d+)\/?$/));
    if (sMatch && parseInt(sMatch[1], 10) === parseInt(season, 10)) {
      seasonUrl = href.startsWith('http') ? href : `${base}${href}`;
      return false;
    }
  });

  const seasonHtml = seasonUrl ? await fetchHtml(seasonUrl) : html;
  if (!seasonHtml) return null;
  const $s = cheerio.load(seasonHtml);

  let episodeUrl = null;
  const targetEpStr = `${season}x${episode}`;

  $s('a[href*="/episodio/"]').each((_, el) => {
    const href = $s(el).attr('href') || '';
    const text = $s(el).text();
    if (matchEpisode(text, href, season, episode) || href.includes(`-${targetEpStr}/`) || href.includes(`-${targetEpStr}`) || href.includes(`_${targetEpStr}`)) {
      episodeUrl = href.startsWith('http') ? href : `${base}${href}`;
      return false;
    }
  });

  if (!episodeUrl) {
    $s('tr').each((_, el) => {
      const rowText = $s(el).text();
      const a = $s(el).find('a[href*="/episodio/"]');
      const href = a.attr('href') || '';
      if (matchEpisode(rowText, href, season, episode)) {
        episodeUrl = href.startsWith('http') ? href : `${base}${href}`;
        return false;
      }
    });
  }

  if (episodeUrl) {
    const epHtml = await fetchHtml(episodeUrl);
    if (epHtml) {
      const res = { url: episodeUrl, html: epHtml };
      setCached(cacheKey, res);
      return res;
    }
  }

  return null;
}

function extractButtons(html) {
  const buttons = [];
  const $ = cheerio.load(html);

  $('div[data-url], [data-url]').each((_, el) => {
    const rawDataUrl = $(el).attr('data-url');
    if (!rawDataUrl) return;

    let targetUrl = '';
    try {
      targetUrl = Buffer.from(rawDataUrl, 'base64').toString('utf8');
      if (targetUrl.includes('url=')) {
        targetUrl = decodeURIComponent(targetUrl.split('url=')[1].split('&')[0]);
      }
    } catch (_) {
      targetUrl = '';
    }

    if (!targetUrl || !targetUrl.startsWith('http')) return;

    // Descartar servidores bloqueados por IP de datacenter
    if (isIpLockedServer(targetUrl)) return;

    const label = $(el).text().trim().replace(/\s+/g, ' ');
    const detectedAudio = audioDe(label) || 'Latino';

    buttons.push({
      url: targetUrl,
      label,
      audio: detectedAudio
    });
  });

  return buttons;
}

// Clasificación de prioridad de servidores: VOE > StreamWish > Vimeos > Otros
function getServerTier(url) {
  if (url.includes('vimeos.net') || url.includes('vimeos.zip')) return 1;
  if (url.includes('streamwish') || url.includes('vibuxer') || url.includes('swdyu') || url.includes('hglink')) return 2;
  if (url.includes('vidhide') || url.includes('filelions') || url.includes('callistanise')) return 3;
  if (isVoeServerUrl(url)) return 4;
  return 5;
}

function unwrapEmbedUrl(rawUrl) {
  if (!rawUrl || !rawUrl.startsWith('http')) return '';
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes('nupload.') && u.pathname.includes('/iframe')) {
      const inner = u.searchParams.get('url');
      if (inner && inner.startsWith('http')) return inner;
    }
  } catch (_) {}
  return rawUrl;
}

function extractPelisFlixButtons(html) {
  const buttons = [];
  const $ = cheerio.load(html);
  const langMap = { '0': 'Latino', '1': 'Castellano', '2': 'Subtitulado' };
  $('select[aria-label="Idioma"] option').each((_, opt) => {
    const val = $(opt).attr('value');
    const lbl = audioDe($(opt).text().trim());
    if (val !== undefined && lbl) langMap[String(val)] = lbl;
  });

  const seen = new Set();
  $('#player-source option, select[data-player-source] option').each((_, el) => {
    const rawVal = $(el).attr('value') || '';
    const targetUrl = unwrapEmbedUrl(rawVal.trim());
    if (!targetUrl || !targetUrl.startsWith('http') || seen.has(targetUrl)) return;
    if (targetUrl.includes('nupload.my/watch') || isIpLockedServer(targetUrl)) return;
    seen.add(targetUrl);

    const langId = String($(el).attr('data-language') || '0');
    buttons.push({
      url: targetUrl,
      label: $(el).text().trim(),
      audio: langMap[langId] || 'Latino'
    });
  });

  return buttons;
}

async function searchPelisFlixMovies(query) {
  if (!query) return [];
  const cacheKey = `pf_search_${query.toLowerCase().trim()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const html = await fetchHtml(`${PELISFLIX_BASE}/?s=${encodeURIComponent(query)}`);
  if (!html) return [];
  const $ = cheerio.load(html);
  const results = [];

  $('article').each((_, el) => {
    const linkEl = $(el).find('h3 a[href*="/pelicula/"], a[href*="/pelicula/"]').first();
    const href = linkEl.attr('href');
    const title = $(el).find('h3 a, h2.Title').first().text().trim() || $(el).find('img').attr('alt')?.trim() || '';
    const yearText = $(el).find('.card-meta, .Year, span').text();
    const yearMatch = yearText.match(/\b(19\d\d|20\d\d)\b/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : null;
    if (href && title && href.includes('/pelicula/')) {
      results.push({
        title,
        href: href.startsWith('http') ? href : `${PELISFLIX_BASE}${href}`,
        year
      });
    }
  });

  if (results.length > 0) setCached(cacheKey, results);
  return results;
}

async function resolveCandidateButtons(buttons, season, episode, maxStreams) {
  if (!Array.isArray(buttons) || buttons.length === 0) return [];
  buttons.sort((a, b) => {
    const aLat = a.audio === 'Latino' ? -1 : 1;
    const bLat = b.audio === 'Latino' ? -1 : 1;
    if (aLat !== bLat) return aLat - bLat;
    return getServerTier(a.url) - getServerTier(b.url);
  });

  const candidateTasks = buttons.slice(0, 4).map(async (btn) => {
    try {
      let resolved = null;
      let server = 'Directo';

      if (btn.url.includes('vimeos.net') || btn.url.includes('vimeos.zip')) {
        server = 'Vimeos';
        resolved = await resolveVimeos(btn.url);
      } else if (btn.url.includes('streamwish') || btn.url.includes('vibuxer') || btn.url.includes('swdyu') || btn.url.includes('hglink')) {
        server = 'StreamWish';
        resolved = await resolveStreamwish(btn.url);
      } else if (btn.url.includes('vidhide') || btn.url.includes('filelions') || btn.url.includes('callistanise') || btn.url.includes('dintezuvio')) {
        server = 'VidHide';
        resolved = await resolveVidhide(btn.url);
      } else if (isVoeServerUrl(btn.url)) {
        server = 'VOE';
        resolved = await resolveVoe(btn.url);
      }

      if (resolved && resolved.url) {
        const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 1800);
        if (alive) {
          return buildStreamObject({
            provider: 'seriesflix',
            serverName: server,
            url: resolved.url,
            quality: resolved.quality || '1080p',
            language: btn.audio || 'latino',
            season,
            episode,
            headers: resolved.headers,
            subtitles: resolved.subtitles
          });
        }
      }
    } catch (_) {}
    return null;
  });

  const settled = await Promise.allSettled(candidateTasks);
  const streams = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value) {
      streams.push(s.value);
    }
  }
  return streams.slice(0, maxStreams);
}

async function getSeriesFlixStreams(media, season = null, episode = null, config = {}) {
  const maxStreams = config.maxWebStreamsPerProvider || 2;

  // Películas -> PelisFlix.bio (hermano de SeriesFlix) extrayendo VOE/embeds limpios
  if (!season || !episode) {
    try {
      const ranked = await searchAndMatch(media, false, searchPelisFlixMovies);
      const match = ranked[0];
      if (!match || !match.href) return [];

      const pageHtml = await fetchHtml(match.href);
      if (!pageHtml) return [];
      const buttons = extractPelisFlixButtons(pageHtml);
      return await resolveCandidateButtons(buttons, null, null, maxStreams);
    } catch (_) {
      return [];
    }
  }

  for (const base of BASES) {
    try {
      const ranked = await searchAndMatch(media, true, (q) => searchSeries(base, q));
      const match = ranked[0];
      if (!match || !match.href) continue;

      const epData = await findEpisodeUrl(base, match.href, season, episode);
      if (!epData || !epData.html) continue;

      const buttons = extractButtons(epData.html);
      const streams = await resolveCandidateButtons(buttons, season, episode, maxStreams);
      if (streams.length > 0) return streams;
    } catch (_) {}
  }

  return [];
}

module.exports = {
  getSeriesFlixStreams
};
