const axios = require('axios');
const cheerio = require('cheerio');
const { matchEpisode, searchAndMatch } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveEmbed, extractEmbed69Entries, detectServerLabel } = require('../extractors/index');
const { isIpLockedServer } = require('../extractors/validator');

const BASE_URL = 'https://pelisplushd.bz';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function searchPelisplus(query) {
  if (!query) return [];
  try {
    const res = await axios.get(`${BASE_URL}/search?s=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': USER_AGENT, 'Referer': `${BASE_URL}/` },
      timeout: 6000
    });
    const $ = cheerio.load(res.data);
    const results = [];

    $('a.Posters-link, .item-pelicula, .items-peliculas article, article.post').each((_, el) => {
      const $el = $(el);
      const dataTitle = $el.attr('data-title') || '';
      let title = dataTitle
        .replace(/^VER\s+/i, '')
        .replace(/\s*\(\d{4}\)?.*$/i, '')
        .replace(/\s+Online\s+Gratis\s+HD$/i, '')
        .trim() || $el.find('h2, h3, .title').first().text().trim();

      const href = $el.attr('href') || $el.find('a').first().attr('href');
      const yearMatch = dataTitle.match(/\((\d{4})\)/) || $el.text().match(/\b(19\d\d|20\d\d)\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

      if (title && href) {
        results.push({
          title,
          href: href.startsWith('http') ? href : `${BASE_URL}${href}`,
          year
        });
      }
    });

    return results;
  } catch (_) {
    return [];
  }
}

function getLangPriority(lang = 'latino') {
  if (lang === 'latino') return 1;
  if (lang === 'subtitulado') return 2;
  return 3;
}

function getServerPriority(url = '', server = '') {
  const t = `${server} ${url}`.toLowerCase();
  if (/vimeos/.test(t)) return 1;
  if (/streamwish|hglink|playnixes|vibuxer|swdyu/.test(t)) return 2;
  if (/vidhide|filelions|peytonepre|smoothpre|minochinos|morencius/.test(t)) return 3;
  if (/filemoon|byse/.test(t)) return 4;
  if (/voe/.test(t)) return 6;
  return 5;
}

async function getPelisplusStreams(media, season = null, episode = null, config = {}) {
  const maxStreams = config.maxWebStreamsPerProvider || 4;
  const isSeries = Boolean(season && episode);
  const rawOptions = [];
  const addOption = (url, language = 'latino', referer = `${BASE_URL}/`, server = '') => {
    if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
    if (rawOptions.some((x) => x.url === url)) return;
    rawOptions.push({ url, language, referer, server });
  };

  try {
    const ranked = await searchAndMatch(media, isSeries, searchPelisplus);
    const matched = ranked[0];
    let targetUrl = matched?.href || null;

    if (targetUrl && isSeries) {
      try {
        const showRes = await axios.get(targetUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
        const $ = cheerio.load(showRes.data);
        let epHref = null;

        $('a[href*="/temporada/"][href*="/capitulo/"], .seasons-episodes a, .episode-item').each((_, el) => {
          const href = $(el).attr('href');
          const text = $(el).text();
          if (href && !href.startsWith('#') && matchEpisode(text, href, season, episode)) {
            epHref = href.startsWith('http') ? href : `${BASE_URL}${href}`;
          }
        });

        targetUrl = epHref;
      } catch (_) {
        targetUrl = null;
      }
    }

    if (targetUrl) {
      try {
        const pageRes = await axios.get(targetUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 });
        const html = typeof pageRes.data === 'string' ? pageRes.data : '';
        if (html) {
          for (const m of html.matchAll(/video\[\d+\]\s*=\s*['"]([^'"]+)['"]/g)) {
            addOption(m[1], 'latino', targetUrl);
          }
          const $ = cheerio.load(html);
          $('iframe[src], [data-video], [data-player]').each((_, el) => {
            const src = $(el).attr('src') || $(el).attr('data-video') || $(el).attr('data-player');
            if (src && !src.includes('google') && !src.includes('youtube')) {
              addOption(src, 'latino', targetUrl);
            }
          });
        }
      } catch (_) {}
    }

    // Fallback directo a embed69 cuando la ficha de serie/película usa botones JS (#sX-eY) o no expuso video[]
    if (rawOptions.length === 0 && media?.imdbId && /^tt\d+$/i.test(media.imdbId)) {
      const sNum = parseInt(season, 10) || 1;
      const ePad = String(parseInt(episode, 10) || 1).padStart(2, '0');
      const directEmbed69 = isSeries
        ? `https://embed69.org/f/${media.imdbId}-${sNum}x${ePad}/`
        : `https://embed69.org/f/${media.imdbId}/`;
      addOption(directEmbed69, 'latino', `${BASE_URL}/`, 'embed69');
    }

    if (rawOptions.length === 0) return [];

    // Expandir enlaces embed69.org si aparecen entre las opciones
    const expanded = [];
    for (const opt of rawOptions) {
      if (/embed69\./i.test(opt.url)) {
        const inner = await extractEmbed69Entries(opt.url, opt.referer || `${BASE_URL}/`);
        for (const item of inner) {
          expanded.push({ url: item.url, language: item.language, referer: opt.url, server: item.server });
        }
      } else if (!isIpLockedServer(opt.url)) {
        expanded.push(opt);
      }
    }

    if (expanded.length === 0) return [];

    const seenEmbeds = new Set();
    const candidates = expanded.filter((c) => {
      if (!c.url || seenEmbeds.has(c.url) || isIpLockedServer(c.url)) return false;
      seenEmbeds.add(c.url);
      return true;
    });

    candidates.sort((a, b) => {
      const diffLang = getLangPriority(a.language) - getLangPriority(b.language);
      if (diffLang !== 0) return diffLang;
      return getServerPriority(a.url, a.server) - getServerPriority(b.url, b.server);
    });

    const settled = await Promise.allSettled(
      candidates.slice(0, 6).map(async (cand) => {
        const res = await resolveEmbed(cand.url, { referer: cand.referer || `${BASE_URL}/`, allowVoe: true });
        if (!res || !res.url) return null;
        return buildStreamObject({
          provider: 'pelisplus',
          serverName: res.serverName || detectServerLabel(cand.url),
          url: res.url,
          quality: res.quality || '1080p',
          language: cand.language,
          season,
          episode,
          headers: res.headers,
          subtitles: res.subtitles
        });
      })
    );

    const streams = [];
    const seenUrls = new Set();
    for (const r of settled) {
      if (r.status !== 'fulfilled' || !r.value || !r.value.url) continue;
      if (seenUrls.has(r.value.url)) continue;
      seenUrls.add(r.value.url);
      streams.push(r.value);
    }

    return streams.slice(0, maxStreams);
  } catch (_) {
    return [];
  }
}

module.exports = {
  searchPelisplus,
  getPelisplusStreams
};
