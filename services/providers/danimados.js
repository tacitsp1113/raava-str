const axios = require('axios');
const cheerio = require('cheerio');
const { getMediaDetails, cleanTitle } = require('../tmdb');
const { searchAndMatch, matchEpisode } = require('../matcher');
const { resolveEmbed, detectServerLabel } = require('../extractors/index');
const { isIpLockedServer } = require('../extractors/validator');

const BASE_URL = 'https://danimados.cc';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function slugify(str = '') {
  return cleanTitle(str).replace(/\s+/g, '-');
}

function classifyAudio(htmlSnippet = '') {
  const s = String(htmlSnippet).toLowerCase();
  if (/\/(?:mx|lat|la)\.(?:png|svg|webp|jpg)|latino/.test(s)) return 'latino';
  if (/\/es\.(?:png|svg|webp|jpg)|castellano/.test(s)) return 'castellano';
  if (/\/(?:us|en|jp|gb)\.(?:png|svg|webp|jpg)|subtitulad|\bsub\b/.test(s)) return 'subtitulado';
  return 'latino';
}

function getServerPriority(url = '', label = '') {
  const text = `${url} ${label}`.toLowerCase();
  if (/vimeos/.test(text)) return 1;
  if (/hglink|streamwish|playnixes|vibuxer|wish/.test(text)) return 2;
  if (/minochinos|morencius|vidhide|peytonepre|smoothpre|filelions/.test(text)) return 3;
  if (/byse|filemoon/.test(text)) return 4;
  if (/voe/.test(text)) return 6;
  return 5;
}

function getAudioPriority(lang = 'latino') {
  if (lang === 'latino') return 1;
  if (lang === 'subtitulado') return 2;
  return 3;
}

function cleanEmbedUrl(raw = '') {
  let u = String(raw || '').trim()
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#038;/g, '&');
  const iframeMatch = u.match(/<iframe[^>]+src=["']([^"']+)["']/i);
  if (iframeMatch) u = iframeMatch[1];
  if (u.startsWith('//')) u = `https:${u}`;
  return /^https?:\/\//i.test(u) ? u : '';
}

async function fetchHtml(url, referer = `${BASE_URL}/`, timeout = 5500) {
  try {
    const res = await axios.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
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

async function searchDanimados(query, isSeries) {
  if (!query) return [];
  const route = isSeries ? 'tvshows' : 'movies';

  // 1. WordPress REST API (fast, structured)
  try {
    const res = await axios.get(
      `${BASE_URL}/wp-json/wp/v2/${route}?search=${encodeURIComponent(query)}&per_page=20&_fields=id,slug,link,title`,
      {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', Referer: `${BASE_URL}/` },
        timeout: 5000
      }
    );
    if (Array.isArray(res.data) && res.data.length > 0) {
      return res.data.map((x) => {
        const title = cheerio.load(`<span>${x.title?.rendered || x.title || ''}</span>`)('span').text().trim();
        return {
          id: x.id,
          slug: x.slug || '',
          title,
          href: x.link || '',
          isSeries
        };
      }).filter((x) => x.title && x.href);
    }
  } catch (_) {}

  // 2. HTML fallback search
  const html = await fetchHtml(`${BASE_URL}/?s=${encodeURIComponent(query).replace(/%20/g, '+')}`);
  if (!html) return [];
  const $ = cheerio.load(html);
  const results = [];
  $('article').each((_, el) => {
    const $el = $(el);
    const $a = $el.find('.title a, a[href*="/series/"], a[href*="/peliculas/"]').first();
    const href = ($a.attr('href') || '').trim();
    const title = $a.text().trim() || ($el.find('img').attr('alt') || '').trim();
    if (!href || !title) return;
    const fullHref = href.startsWith('http') ? href : `${BASE_URL}${href}`;
    results.push({
      title,
      href: fullHref,
      slug: (fullHref.match(/\/(?:series|peliculas)\/([^/?#]+)/i) || [])[1] || '',
      isSeries: /\/series\//i.test(fullHref)
    });
  });
  return results;
}

async function findEpisodePageUrl(seriesItem, season, episode) {
  const s = parseInt(season, 10) || 1;
  const e = parseInt(episode, 10) || 1;
  const html = await fetchHtml(seriesItem.href);
  if (html) {
    const $ = cheerio.load(html);
    let found = null;
    $('a[href*="/episodios/"]').each((_, el) => {
      const href = ($(el).attr('href') || '').trim();
      const text = $(el).text().trim();
      if (matchEpisode(text, href, s, e)) {
        found = href.startsWith('http') ? href : `${BASE_URL}${href}`;
        return false;
      }
    });
    if (found) return found;
  }

  const slug = seriesItem.slug || (seriesItem.href.match(/\/series\/([^/?#]+)/i) || [])[1];
  return slug ? `${BASE_URL}/episodios/${slug}-${s}x${e}/` : null;
}

async function fetchEmbedForOption(pageUrl, opt, playMethod) {
  const tryAjax = async () => {
    const res = await axios.post(
      `${BASE_URL}/wp-admin/admin-ajax.php`,
      `action=doo_player_ajax&post=${encodeURIComponent(opt.post)}&nume=${encodeURIComponent(opt.nume)}&type=${encodeURIComponent(opt.type)}`,
      {
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          'Origin': BASE_URL,
          'Referer': pageUrl
        },
        timeout: 4500
      }
    );
    return cleanEmbedUrl(res.data?.embed_url);
  };

  const tryJson = async () => {
    const res = await axios.get(
      `${BASE_URL}/wp-json/dooplayer/v2/${encodeURIComponent(opt.post)}/${encodeURIComponent(opt.type)}/${encodeURIComponent(opt.nume)}`,
      {
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest',
          'Referer': pageUrl
        },
        timeout: 4500
      }
    );
    return cleanEmbedUrl(res.data?.embed_url);
  };

  const steps = /ajax/i.test(playMethod) ? [tryAjax, tryJson] : [tryJson, tryAjax];
  for (const step of steps) {
    try {
      const url = await step();
      if (url) return url;
    } catch (_) {}
  }
  return '';
}

async function extractEmbedCandidates(pageUrl, isSeries) {
  const html = await fetchHtml(pageUrl);
  if (!html) return [];

  const $ = cheerio.load(html);
  const playMethodMatch = html.match(/["']play_method["']\s*:\s*["']([^"']+)["']/);
  const playMethod = playMethodMatch ? playMethodMatch[1] : 'ajax';
  const defaultType = isSeries ? 'tv' : 'movie';

  const options = [];
  $('#playeroptions li, ul#playeroptionsul li').each((_, el) => {
    const $li = $(el);
    const post = ($li.attr('data-post') || '').trim();
    const nume = ($li.attr('data-nume') || '').trim();
    const type = ($li.attr('data-type') || defaultType).trim();
    if (!post || !nume || nume === 'trailer') return;

    const label = $li.find('.title').text().trim();
    const audio = classifyAudio($li.html() || $li.text());
    options.push({ post, nume, type, label, audio });
  });

  const candidates = [];
  const seen = new Set();

  if (options.length > 0) {
    const fetched = await Promise.all(
      options.slice(0, 8).map(async (opt) => {
        const url = await fetchEmbedForOption(pageUrl, opt, playMethod);
        return url ? { url, audio: opt.audio, label: opt.label } : null;
      })
    );
    for (const item of fetched) {
      if (!item || seen.has(item.url) || isIpLockedServer(item.url)) continue;
      seen.add(item.url);
      candidates.push(item);
    }
  }

  $('iframe').each((_, el) => {
    const raw = $(el).attr('data-src') || $(el).attr('src') || '';
    const url = cleanEmbedUrl(raw);
    if (!url || seen.has(url) || isIpLockedServer(url)) return;
    if (/youtube|facebook|google|twitter|danimados\.cc/i.test(url)) return;
    seen.add(url);
    candidates.push({ url, audio: 'latino', label: '' });
  });

  candidates.sort((a, b) => {
    const diffLang = getAudioPriority(a.audio) - getAudioPriority(b.audio);
    if (diffLang !== 0) return diffLang;
    return getServerPriority(a.url, a.label) - getServerPriority(b.url, b.label);
  });

  return candidates;
}

async function getStreams(tmdbId, mediaType = 'movie', season = null, episode = null) {
  if (!tmdbId) return [];
  const isSeries = mediaType === 'tv' || mediaType === 'series';

  try {
    const media = await getMediaDetails(isSeries ? 'series' : 'movie', String(tmdbId));
    if (!media || !media.title) return [];

    let ranked = await searchAndMatch(media, isSeries, (q) => searchDanimados(q, isSeries));
    let match = ranked[0] || null;

    // Slug fallback if search returned empty
    if (!match) {
      for (const t of [media.title, media.originalTitle].filter(Boolean)) {
        const s = slugify(t);
        if (!s) continue;
        const directUrl = `${BASE_URL}/${isSeries ? 'series' : 'peliculas'}/${s}/`;
        const directHtml = await fetchHtml(directUrl);
        if (directHtml && (isSeries ? /\/episodios\//i.test(directHtml) : /playeroptions/i.test(directHtml))) {
          match = { title: t, slug: s, href: directUrl, isSeries };
          break;
        }
      }
    }

    if (!match || !match.href) return [];

    const pageUrl = isSeries ? await findEpisodePageUrl(match, season, episode) : match.href;
    if (!pageUrl) return [];

    const candidates = await extractEmbedCandidates(pageUrl, isSeries);
    if (candidates.length === 0) return [];

    const settled = await Promise.allSettled(
      candidates.slice(0, 6).map(async (cand) => {
        const res = await resolveEmbed(cand.url, { referer: `${BASE_URL}/`, allowVoe: true });
        if (!res || !res.url) return null;
        const srvLabel = res.serverName || detectServerLabel(cand.url);
        return {
          name: `Danimados (${srvLabel})`,
          title: srvLabel,
          provider: 'danimados',
          url: res.url,
          quality: res.quality || '720p',
          language: cand.audio,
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
