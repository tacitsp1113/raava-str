const axios = require('axios');
const cheerio = require('cheerio');
const { getMediaDetails } = require('../tmdb');
const { searchAndMatch, matchEpisode } = require('../matcher');
const { detectHlsQuality, isStreamAlive } = require('../extractors/validator');

const BASE_URL = 'https://pelis182.net';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#039;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function normalizeWpPost(rawTitle, link, slug = '') {
  const decoded = decodeHtmlEntities(rawTitle).replace(/\s+/g, ' ').trim();
  const yearMatch = decoded.match(/\((\d{4})\)/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : null;
  const seasonMatch = `${slug} ${decoded}`.match(/temporada[\s\-–—]*(\d+)/i);
  const seasonNum = seasonMatch ? parseInt(seasonMatch[1], 10) : null;
  const isSeries = Boolean(seasonNum || /todas[-\s]+las[-\s]+temporadas/i.test(`${slug} ${decoded}`));

  const cleanName = decoded
    .replace(/\(\s*\d{4}\s*\)/g, ' ')
    .replace(/\s*[–—\-:]?\s*todas\s+las\s+temporadas.*$/i, '')
    .replace(/\s*[–—\-:]?\s*temporada\s*\d+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: cleanName,
    href: link,
    slug,
    // Las páginas de temporadas posteriores usan el año de la temporada (ej. 2022) y no el de estreno (2016)
    year: isSeries && seasonNum && seasonNum > 1 ? null : year,
    isSeries,
    seasonNum
  };
}

async function searchPelis182(query) {
  if (!query || typeof query !== 'string') return [];

  try {
    const res = await axios.get(
      `${BASE_URL}/wp-json/wp/v2/posts?search=${encodeURIComponent(query)}&per_page=12&_fields=title,link,slug`,
      {
        headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/`, Accept: 'application/json' },
        timeout: 6000
      }
    );
    if (Array.isArray(res.data) && res.data.length > 0) {
      return res.data
        .filter(p => p && p.link && p.title?.rendered)
        .map(p => normalizeWpPost(p.title.rendered, p.link, p.slug || ''));
    }
  } catch (_) {}

  try {
    const res = await axios.get(`${BASE_URL}/?s=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
      timeout: 6000
    });
    const $ = cheerio.load(typeof res.data === 'string' ? res.data : '');
    const items = [];
    const seen = new Set();

    $('article a[href], .TPost a[href], h2 a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href || !href.startsWith(BASE_URL) || seen.has(href)) return;
      const text = ($(el).attr('title') || $(el).text() || '').trim();
      if (!text) return;
      seen.add(href);
      items.push(normalizeWpPost(text, href, href));
    });
    return items;
  } catch (_) {
    return [];
  }
}

async function resolvePaulinito(embedUrl, pageUrl) {
  try {
    const res = await axios.get(embedUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': pageUrl
      },
      timeout: 6500
    });
    const html = typeof res.data === 'string' ? res.data : '';
    if (!html) return null;

    const srcBlock = (html.match(/sources\s*:\s*(\[[\s\S]*?\])/) || [])[1] || html;
    const m3u8Match = srcBlock.match(/["'](https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)["']/i);
    if (!m3u8Match) return null;

    const streamUrl = m3u8Match[1].replace(/\\\//g, '/');
    const headers = {
      'User-Agent': USER_AGENT,
      'Referer': 'https://paulinito.com/',
      'Origin': 'https://paulinito.com'
    };

    const alive = await isStreamAlive(streamUrl, headers, 2200);
    if (!alive) return null;

    const realQuality = (await detectHlsQuality(streamUrl, headers, 1800)) || '1080p';

    const subtitles = [];
    const tracksBlock = (html.match(/tracks\s*:\s*(\[[\s\S]*?\])/) || [])[1] || '';
    for (const tm of tracksBlock.matchAll(/["'](https?:\/\/[^"'\s\\]+\.(?:srt|vtt)[^"'\s\\]*)["']/gi)) {
      const subUrl = tm[1].replace(/\\\//g, '/');
      if (!/thumbnail\.vtt/i.test(subUrl)) {
        subtitles.push({ lang: 'es', url: subUrl });
      }
    }

    return {
      url: streamUrl,
      quality: realQuality,
      headers,
      subtitles
    };
  } catch (_) {
    return null;
  }
}

function extractEmbedUrlsFromHtml(html, isSeries, season, episode) {
  const $ = cheerio.load(typeof html === 'string' ? html : '');
  const urls = [];
  const pushUrl = (u) => {
    if (u && typeof u === 'string' && /paulinito\.com\/player\//i.test(u) && !urls.includes(u)) {
      urls.push(u);
    }
  };

  if (isSeries) {
    $('.server-button[data-iframe]').each((_, el) => {
      const label = ($(el).attr('data-episode-label') || $(el).attr('aria-label') || $(el).text() || '').trim();
      const sNum = parseInt(season, 10);
      const eNum = parseInt(episode, 10);
      const exactLabel = new RegExp(`\\bT0*${sNum}X0*${eNum}\\b`, 'i').test(label);
      if (!exactLabel && !matchEpisode(label, '', sNum, eNum)) return;

      const iframeHtml = decodeHtmlEntities($(el).attr('data-iframe') || '');
      const srcMatch = iframeHtml.match(/src=["']([^"']+)["']/i);
      if (srcMatch) pushUrl(srcMatch[1]);
    });
  } else {
    $('iframe[src]').each((_, el) => pushUrl($(el).attr('src')));
    $('.server-button[data-iframe]').each((_, el) => {
      const iframeHtml = decodeHtmlEntities($(el).attr('data-iframe') || '');
      const srcMatch = iframeHtml.match(/src=["']([^"']+)["']/i);
      if (srcMatch) pushUrl(srcMatch[1]);
    });
  }

  return urls;
}

async function resolvePageStreams(pageUrl, isSeries, season, episode) {
  try {
    const pageRes = await axios.get(pageUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
      timeout: 6500
    });
    const embedUrls = extractEmbedUrlsFromHtml(pageRes.data, isSeries, season, episode);
    if (embedUrls.length === 0) return [];

    const settled = await Promise.allSettled(embedUrls.slice(0, 3).map(u => resolvePaulinito(u, pageUrl)));
    const out = [];
    for (const r of settled) {
      if (r.status !== 'fulfilled' || !r.value) continue;
      const v = r.value;
      const epTag = isSeries ? ` · T${season}E${episode}` : '';
      out.push({
        name: 'Pelis182 (Paulinito)',
        title: `🎬 ${String(v.quality || '1080p').toUpperCase()} · Paulinito\n🇲🇽 Español Latino\n⚡ Pelis182${epTag}`,
        url: v.url,
        quality: v.quality || '1080p',
        language: 'latino',
        headers: v.headers,
        subtitles: v.subtitles
      });
    }
    return out;
  } catch (_) {
    return [];
  }
}

/**
 * Obtiene streams en Español Latino (hasta 1080p real vía Paulinito) desde pelis182.net
 */
async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const isSeries = mediaType === 'tv' || mediaType === 'series';
    const meta = await getMediaDetails(isSeries ? 'series' : 'movie', String(tmdbId));
    if (!meta || (!meta.title && !meta.originalTitle)) return [];

    const ranked = await searchAndMatch(meta, isSeries, searchPelis182);
    if (ranked.length === 0) return [];

    if (isSeries) {
      const sNum = parseInt(season, 10) || 1;
      const exactSeason = ranked.find(c => c.seasonNum === sNum)
        || ranked.find(c => /todas/i.test(c.slug || ''))
        || ranked[0];
      return await resolvePageStreams(exactSeason.href, true, sNum, parseInt(episode, 10) || 1);
    }

    const firstTry = await resolvePageStreams(ranked[0].href, false, null, null);
    if (firstTry.length > 0) return firstTry;
    if (ranked[1] && ranked[1].href) {
      return await resolvePageStreams(ranked[1].href, false, null, null);
    }
    return [];
  } catch (_) {
    return [];
  }
}

module.exports = {
  getStreams,
  searchPelis182
};
