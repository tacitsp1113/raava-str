const axios = require('axios');
const cheerio = require('cheerio');
const { getMediaDetails } = require('../tmdb');
const { searchAndMatch } = require('../matcher');
const { resolveEmbed, detectServerLabel } = require('../extractors/index');
const { isIpLockedServer } = require('../extractors/validator');

const BASE_URL = 'https://areshd.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const SKIP_LABEL_RE = /youtube|netu|waaw|hqq|dood|streamtape|uqload|mixdrop|mp4upload/i;

function classifyAudio(label = '') {
  const s = String(label).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/latino|\blat\b|latam|mexic|\bmx\b|419/.test(s)) return 'latino';
  if (/castellano|espana|\bcast\b|\besp\b/.test(s)) return 'castellano';
  if (/subtitulad|\bvose\b|\bsub\b|\bsubs\b|ingles|english|original/.test(s)) return 'subtitulado';
  return 'latino';
}

function getServerPriority(label = '') {
  const s = String(label).toLowerCase();
  if (s.includes('vimeos')) return 1;
  if (s.includes('streamwish') || s.includes('wish')) return 2;
  if (s.includes('vidhide') || s.includes('filelions')) return 3;
  if (s.includes('filemoon') || s.includes('byse')) return 4;
  if (s.includes('goodstream')) return 5;
  if (s.includes('voe')) return 6;
  return 7;
}

function getAudioPriority(lang = 'latino') {
  if (lang === 'latino') return 1;
  if (lang === 'subtitulado') return 2;
  return 3;
}

async function fetchHtml(url, referer = `${BASE_URL}/`, timeout = 5500) {
  try {
    const res = await axios.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-MX,es;q=0.9,en;q=0.8',
        'Referer': referer
      },
      timeout,
      maxRedirects: 3
    });
    return typeof res.data === 'string' ? res.data : '';
  } catch (_) {
    return '';
  }
}

async function searchAresHD(query) {
  if (!query) return [];
  const html = await fetchHtml(`${BASE_URL}/search/${encodeURIComponent(query).replace(/%20/g, '+')}`);
  if (!html) return [];

  const $ = cheerio.load(html);
  const results = [];
  const seen = new Set();

  $('a.Posters-link').each((_, el) => {
    const $el = $(el);
    const rawHref = ($el.attr('href') || '').trim();
    if (!rawHref) return;
    const href = rawHref.startsWith('http') ? rawHref : `${BASE_URL}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
    if (seen.has(href)) return;

    const rawTitle = (
      $el.find('.listing-content p').first().text() ||
      $el.find('img.Posters-img').attr('alt') ||
      $el.find('img[alt!=""]').first().attr('alt') ||
      ''
    ).trim();
    if (!rawTitle) return;

    const yearMatch = rawTitle.match(/\b(19\d\d|20\d\d)\b/);
    seen.add(href);
    results.push({
      title: rawTitle,
      href,
      year: yearMatch ? parseInt(yearMatch[1], 10) : null,
      isSeries: /\/serie\//i.test(href)
    });
  });

  return results;
}

async function resolveEpisodeUrl(seriesUrl, season, episode) {
  const s = parseInt(season, 10) || 1;
  const e = parseInt(episode, 10) || 1;
  const slugMatch = seriesUrl.match(/\/serie\/([^/?#]+)/i);
  if (slugMatch) {
    return `${BASE_URL}/episodio/${slugMatch[1]}-temporada-${s}-episodio-${e}`;
  }

  const html = await fetchHtml(seriesUrl);
  if (!html) return null;
  const m = html.match(new RegExp(`"slug":"([^"]*${s}-episodio-${e}(?!\\d)[^"]*)"`, 'i'));
  return m ? `${BASE_URL}/episodio/${m[1]}` : null;
}

function extractPlayerEntries(html) {
  const $ = cheerio.load(html);
  const tabLangs = [];
  $('li.pres > a.playr').each((_, el) => {
    const text = $(el).text().trim();
    if (text && !$(el).parent().attr('data-tr')) {
      tabLangs.push(classifyAudio(text));
    }
  });

  const entries = [];
  const lists = $('ul.TbVideoNv').filter((_, ul) => $(ul).find('li.pres[data-tr]').length > 0);
  lists.each((idx, ul) => {
    const audio = tabLangs[idx] || 'latino';
    $(ul).find('li.pres[data-tr]').each((_, li) => {
      const tr = ($(li).attr('data-tr') || '').trim();
      const srvText = $(li).find('a.playr').text().trim();
      if (!tr || SKIP_LABEL_RE.test(srvText)) return;

      const trUrl = tr.startsWith('http') ? tr : `${BASE_URL}${tr.startsWith('/') ? '' : '/'}${tr}`;
      entries.push({ trUrl, srvText, audio });
    });
  });

  entries.sort((a, b) => {
    const diffLang = getAudioPriority(a.audio) - getAudioPriority(b.audio);
    if (diffLang !== 0) return diffLang;
    return getServerPriority(a.srvText) - getServerPriority(b.srvText);
  });

  return entries;
}

async function resolveTrRedirect(trUrl, pageUrl) {
  const html = await fetchHtml(trUrl, pageUrl, 4500);
  if (!html) return '';
  const m = html.match(/var\s+url\s*=\s*(['"])([^'"]+)\1/i);
  return m ? m[2].trim() : '';
}

async function getStreams(tmdbId, mediaType = 'movie', season = null, episode = null) {
  if (!tmdbId) return [];
  const isSeries = mediaType === 'tv' || mediaType === 'series';

  try {
    const media = await getMediaDetails(isSeries ? 'series' : 'movie', String(tmdbId));
    if (!media || !media.title) return [];

    const ranked = await searchAndMatch(media, isSeries, searchAresHD);
    const match = ranked[0];
    if (!match || !match.href) return [];

    const pageUrl = isSeries ? await resolveEpisodeUrl(match.href, season, episode) : match.href;
    if (!pageUrl) return [];

    const pageHtml = await fetchHtml(pageUrl);
    if (!pageHtml) return [];

    const entries = extractPlayerEntries(pageHtml);
    if (entries.length === 0) return [];

    const resolvedEmbeds = await Promise.all(
      entries.slice(0, 8).map(async (entry) => {
        const embedUrl = await resolveTrRedirect(entry.trUrl, pageUrl);
        if (!embedUrl || isIpLockedServer(embedUrl)) return null;
        return { url: embedUrl, audio: entry.audio, label: entry.srvText };
      })
    );

    const seenEmbeds = new Set();
    const validEmbeds = resolvedEmbeds.filter((item) => {
      if (!item || !item.url || seenEmbeds.has(item.url)) return false;
      seenEmbeds.add(item.url);
      return true;
    });

    const settled = await Promise.allSettled(
      validEmbeds.slice(0, 6).map(async (item) => {
        const res = await resolveEmbed(item.url, { referer: `${BASE_URL}/`, allowVoe: true });
        if (!res || !res.url) return null;
        const srvLabel = res.serverName || detectServerLabel(item.url);
        return {
          name: `AresHD (${srvLabel})`,
          title: srvLabel,
          provider: 'areshd',
          url: res.url,
          quality: res.quality || '720p',
          language: item.audio,
          headers: res.headers,
          subtitles: res.subtitles || []
        };
      })
    );

    const results = [];
    const seenUrls = new Set();
    for (const r of settled) {
      if (r.status !== 'fulfilled' || !r.value || !r.value.url) continue;
      if (seenUrls.has(r.value.url)) continue;
      seenUrls.add(r.value.url);
      results.push(r.value);
    }

    return results;
  } catch (_) {
    return [];
  }
}

module.exports = {
  getStreams
};
