const axios = require('axios');
const cheerio = require('cheerio');
const { getMediaDetails } = require('../tmdb');
const { searchAndMatch } = require('../matcher');
const { resolveEmbed, detectServerLabel } = require('../extractors/index');
const { isIpLockedServer } = require('../extractors/validator');

const GNULA_LIFE_BASE = 'https://gnula.life';
const GNULA_ONE_BASE = 'https://www2.gnula.one';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const SKIP_HOST_RE = /powvideo|streamplay|fembed|streamsb|plustream|1fichier|uptobox|filemirage|filepv|multiup|formatearwindows|waaw|netu|hqq|jetload|player\.cuevana\.ac|streamtape|dood/i;

function classifyAudio(raw = '') {
  const s = String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/latino|\blat\b|\bmx\b/.test(s)) return 'latino';
  if (/spanish|espanol|castellano|\besp\b|\bcas\b/.test(s)) return 'castellano';
  if (/english|ingles|\bsub\b|vose|original/.test(s)) return 'subtitulado';
  return 'latino';
}

function getAudioPriority(lang = 'latino') {
  if (lang === 'latino') return 1;
  if (lang === 'subtitulado') return 2;
  return 3;
}

function getServerPriority(label = '', url = '') {
  const t = `${label} ${url}`.toLowerCase();
  if (/vimeos/.test(t)) return 1;
  if (/streamwish|wish|hglink|playnixes|vibuxer/.test(t)) return 2;
  if (/vidhide|filelions|peytonepre|smoothpre|minochinos|morencius/.test(t)) return 3;
  if (/filemoon|byse/.test(t)) return 4;
  if (/voe/.test(t)) return 6;
  return 5;
}

async function fetchHtml(url, referer = `${GNULA_LIFE_BASE}/`, timeout = 5500) {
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

function parseGnulaLifeSearch(html) {
  if (!html) return [];
  const cut = html.search(/Top de la semana/i);
  const zone = cut > 0 ? html.slice(0, cut) : html;
  const $ = cheerio.load(zone);
  const results = [];
  const seen = new Set();

  $('article').each((_, el) => {
    const $el = $(el);
    const href = ($el.find('a').first().attr('href') || '').trim();
    if (!href) return;
    const fullHref = href.startsWith('http') ? href : `${GNULA_LIFE_BASE}${href.startsWith('/') ? '' : '/'}${href}`;
    if (seen.has(fullHref)) return;

    const title = ($el.find('img').attr('alt') || $el.find('h2, h3').first().text() || '').trim();
    const yearMatch = $el.find('span').text().match(/\b(19\d\d|20\d\d)\b/);
    if (!title) return;

    seen.add(fullHref);
    results.push({
      title,
      href: fullHref,
      year: yearMatch ? parseInt(yearMatch[1], 10) : null,
      isSeries: /\/series\//i.test(fullHref)
    });
  });

  return results;
}

function extractNextDataProps(html) {
  const m = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1])?.props?.pageProps || null;
  } catch (_) {
    return null;
  }
}

function extractLifePlayers(html) {
  const props = extractNextDataProps(html);
  const playersObj = props && (props.episode?.players || props.post?.players || props.players);
  const list = [];

  if (playersObj && typeof playersObj === 'object') {
    for (const langKey of Object.keys(playersObj)) {
      if (!Array.isArray(playersObj[langKey])) continue;
      for (const p of playersObj[langKey]) {
        if (p && p.result) {
          list.push({
            audio: classifyAudio(langKey),
            server: String(p.cyberlocker || ''),
            url: String(p.result)
          });
        }
      }
    }
    if (list.length > 0) return list;
  }

  let raw = String(html || '');
  if (raw.includes('\\"players\\"')) raw = raw.replace(/\\"/g, '"');
  const idx = raw.indexOf('"players"');
  if (idx < 0) return list;
  const slice = raw.slice(idx, idx + 60000);
  for (const langKey of ['latino', 'spanish', 'english']) {
    const arrMatch = slice.match(new RegExp(`"${langKey}"\\s*:\\s*\\[([\\s\\S]*?)\\]`));
    if (!arrMatch) continue;
    for (const objStr of arrMatch[1].match(/\{[^{}]*\}/g) || []) {
      const urlMatch = objStr.match(/"result"\s*:\s*"([^"]*)"/);
      const srvMatch = objStr.match(/"cyberlocker"\s*:\s*"([^"]*)"/);
      if (urlMatch) {
        list.push({
          audio: classifyAudio(langKey),
          server: srvMatch ? srvMatch[1] : '',
          url: urlMatch[1].replace(/\\\//g, '/')
        });
      }
    }
  }
  return list;
}

async function resolvePlayerRedirect(url, referer) {
  let clean = String(url || '').trim();
  if (!clean) return '';
  if (clean.startsWith('//')) clean = `https:${clean}`;
  else if (clean.startsWith('/')) clean = `${GNULA_LIFE_BASE}${clean}`;
  if (!/^https?:\/\//i.test(clean)) return '';

  if (SKIP_HOST_RE.test(clean) || isIpLockedServer(clean)) return '';
  if (!clean.includes('gnula.life')) return clean;

  const html = await fetchHtml(clean, referer, 4500);
  if (!html) return '';
  const m = html.match(/(?:var|let|const)\s+url\s*=\s*['"]([^'"]+)['"]/) || html.match(/\burl\s*=\s*'([^']+)'/);
  if (m) return m[1].replace(/\\\//g, '/');
  const iframe = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
  return iframe ? iframe[1].replace(/&amp;/g, '&') : '';
}

async function getGnulaLifeCandidates(media, isSeries, season, episode) {
  const ranked = await searchAndMatch(media, isSeries, async (q) => {
    const html = await fetchHtml(`${GNULA_LIFE_BASE}/search?q=${encodeURIComponent(q)}`, `${GNULA_LIFE_BASE}/`);
    return parseGnulaLifeSearch(html);
  });
  const match = ranked[0];
  if (!match || !match.href) return [];

  let pageUrl = match.href;
  if (isSeries) {
    const seriesHtml = await fetchHtml(match.href, `${GNULA_LIFE_BASE}/`);
    const props = extractNextDataProps(seriesHtml);
    const serie = props && (props.post || props.serie || props.thisSerie);
    const sNum = parseInt(season, 10) || 1;
    const eNum = parseInt(episode, 10) || 1;
    const foundSeason = serie && (serie.seasons || []).find((s) => Number(s.number) === sNum);
    const foundEp = foundSeason && (foundSeason.episodes || []).find((x) => Number(x.number) === eNum);
    const slugName = (foundEp?.slug?.name) || match.href.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop();
    const epSeason = foundEp?.slug?.season || sNum;
    const epNum = foundEp?.slug?.episode || eNum;
    pageUrl = `${GNULA_LIFE_BASE}/series/${slugName}/seasons/${epSeason}/episodes/${epNum}`;
  }

  const pageHtml = await fetchHtml(pageUrl, `${GNULA_LIFE_BASE}/`);
  if (!pageHtml) return [];

  const rawPlayers = extractLifePlayers(pageHtml).filter((p) => !SKIP_HOST_RE.test(`${p.server} ${p.url}`));
  if (rawPlayers.length === 0) return [];

  const resolved = await Promise.all(
    rawPlayers.slice(0, 10).map(async (p) => {
      const embedUrl = await resolvePlayerRedirect(p.url, pageUrl);
      if (!embedUrl || SKIP_HOST_RE.test(embedUrl) || isIpLockedServer(embedUrl)) return null;
      return { url: embedUrl, audio: p.audio, server: p.server, referer: `${GNULA_LIFE_BASE}/` };
    })
  );

  return resolved.filter(Boolean);
}

async function getGnulaOneMovieCandidates(media) {
  const ranked = await searchAndMatch(media, false, async (q) => {
    const html = await fetchHtml(`${GNULA_ONE_BASE}/?s=${encodeURIComponent(q).replace(/%20/g, '+')}`, `${GNULA_ONE_BASE}/`);
    if (!html) return [];
    const cut = html.indexOf('<div id="content">');
    const zone = cut >= 0 ? html.slice(cut) : html;
    const $ = cheerio.load(zone);
    const items = [];
    $('a[title]').each((_, el) => {
      const href = ($(el).attr('href') || '').trim();
      const rawTitle = ($(el).attr('title') || '').trim();
      if (!href || !rawTitle || !$(el).find('[data-lazyload]').length) return;
      const yearMatch = rawTitle.match(/\((\d{4})\)/);
      items.push({
        title: rawTitle.replace(/\(\d{4}\)/g, '').trim(),
        href: href.startsWith('http') ? href : `${GNULA_ONE_BASE}${href}`,
        year: yearMatch ? parseInt(yearMatch[1], 10) : null,
        isSeries: false
      });
    });
    return items;
  });

  const match = ranked[0];
  if (!match || !match.href) return [];

  const html = await fetchHtml(match.href, `${GNULA_ONE_BASE}/`);
  if (!html) return [];
  const $ = cheerio.load(html);
  const rawLinks = [];
  $('[data-lazy-src]').each((_, el) => {
    const u = ($(el).attr('data-lazy-src') || '').trim();
    if (u) rawLinks.push(u);
  });

  const out = [];
  for (const link of rawLinks) {
    if (/links\.cuevana\.ac/i.test(link)) {
      const h = await fetchHtml(link, match.href, 4000);
      for (const m of h.matchAll(/go_to_player[^']*'([^']+)'/gi)) out.push(m[1]);
    } else {
      out.push(link);
    }
  }

  return out
    .filter((u) => /^https?:\/\//i.test(u) && !SKIP_HOST_RE.test(u) && !isIpLockedServer(u))
    .map((u) => {
      const langMatch = u.match(/#(?:lang|idioma)=([^&#]+)/i);
      return {
        url: u.replace(/#.*$/, ''),
        audio: langMatch ? classifyAudio(langMatch[1]) : 'latino',
        server: '',
        referer: `${GNULA_ONE_BASE}/`
      };
    });
}

async function getStreams(tmdbId, mediaType = 'movie', season = null, episode = null) {
  if (!tmdbId) return [];
  const isSeries = mediaType === 'tv' || mediaType === 'series';

  try {
    const media = await getMediaDetails(isSeries ? 'series' : 'movie', String(tmdbId));
    if (!media || !media.title) return [];

    let candidates = await getGnulaLifeCandidates(media, isSeries, season, episode);
    if (candidates.length === 0 && !isSeries) {
      candidates = await getGnulaOneMovieCandidates(media);
    }
    if (candidates.length === 0) return [];

    const seenEmbeds = new Set();
    const unique = candidates.filter((c) => {
      if (!c.url || seenEmbeds.has(c.url)) return false;
      seenEmbeds.add(c.url);
      return true;
    });

    unique.sort((a, b) => {
      const diffLang = getAudioPriority(a.audio) - getAudioPriority(b.audio);
      if (diffLang !== 0) return diffLang;
      return getServerPriority(a.server, a.url) - getServerPriority(b.server, b.url);
    });

    const settled = await Promise.allSettled(
      unique.slice(0, 6).map(async (cand) => {
        const res = await resolveEmbed(cand.url, { referer: cand.referer, allowVoe: true });
        if (!res || !res.url) return null;
        const srvLabel = res.serverName || detectServerLabel(cand.url);
        return {
          name: `Gnula (${srvLabel})`,
          title: srvLabel,
          provider: 'gnula',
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
