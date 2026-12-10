const axios = require('axios');
const cheerio = require('cheerio');
const { searchAndMatch } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveVidhide, resolveStreamwish } = require('../extractors/vidhide');
const { resolveVoe, isVoeServerUrl } = require('../extractors/voe');
const { isStreamAlive, isIpLockedServer } = require('../extractors/validator');

const BASE_URL = 'https://www.lacartoons.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function resolveEmbedOrigin(url) {
  try {
    const cleanUrl = String(url || '').trim();
    const res1 = await axios.get(cleanUrl, {
      headers: { 'User-Agent': USER_AGENT, 'Referer': `${BASE_URL}/` },
      timeout: 5000
    });
    const html1 = typeof res1.data === 'string' ? res1.data : '';
    const sp1 = html1.match(/<script id="so-play"[^>]*>([\s\S]*?)<\/script>/);
    if (!sp1) return null;

    const json1 = JSON.parse(sp1[1]);
    let data = json1.data || {};
    if (!data.hls && !data.mp4 && data.ad) {
      const qs = new URLSearchParams({ ref: `${BASE_URL}/`, ad: data.ad });
      const sep = cleanUrl.includes('?') ? '&' : '?';
      const res2 = await axios.get(`${cleanUrl}${sep}${qs.toString()}`, {
        headers: { 'User-Agent': USER_AGENT, 'Referer': cleanUrl },
        timeout: 5000
      });
      const html2 = typeof res2.data === 'string' ? res2.data : '';
      const sp2 = html2.match(/<script id="so-play"[^>]*>([\s\S]*?)<\/script>/);
      if (sp2) {
        data = JSON.parse(sp2[1]).data || data;
      }
    }

    const finalUrl = data.hls || data.mp4 || '';
    if (!finalUrl) return null;
    return {
      url: finalUrl,
      quality: '720p',
      format: data.hls ? 'hls' : 'mp4',
      headers: { 'User-Agent': USER_AGENT, 'Referer': cleanUrl }
    };
  } catch (_) {
    return null;
  }
}

async function searchLACartoons(query) {
  if (!query) return [];
  const cleanQuery = String(query).replace(/[,:;!?¡¿'"]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanQuery) return [];
  try {
    const res = await axios.get(`${BASE_URL}/?Titulo=${encodeURIComponent(cleanQuery)}`, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 5000
    });
    const $ = cheerio.load(res.data);
    const results = [];
    const seen = new Set();

    $('a[href*="/serie/"]').each((_, el) => {
      const $el = $(el);
      const href = $el.attr('href') || '';
      if (!href || href.includes('/serie/capitulo/') || seen.has(href)) return;

      const title = $el.find('.nombre-serie, h2, .title').first().text().trim();
      const yearText = $el.find('.marcador-ano').first().text().trim();
      const year = yearText ? parseInt(yearText, 10) : null;

      if (title) {
        seen.add(href);
        results.push({
          title,
          href: href.startsWith('http') ? href : `${BASE_URL}${href}`,
          year: Number.isFinite(year) ? year : null,
          isSeries: true
        });
      }
    });

    return results;
  } catch (_) {
    return [];
  }
}

async function resolveOkRu(url) {
  try {
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 4000 });
    const match = res.data.match(/data-options="([^"]+)"/);
    if (!match) return null;
    const decoded = match[1].replace(/&quot;/g, '"');
    const parsed = JSON.parse(decoded);
    const metadata = typeof parsed.flashvars?.metadata === 'string' ? JSON.parse(parsed.flashvars.metadata) : parsed.flashvars?.metadata;
    if (metadata?.hlsManifestUrl) {
      return {
        url: metadata.hlsManifestUrl,
        quality: '720p',
        format: 'hls',
        headers: { 'User-Agent': USER_AGENT }
      };
    }
    if (Array.isArray(metadata?.videos) && metadata.videos.length > 0) {
      const best = metadata.videos[metadata.videos.length - 1];
      return {
        url: best.url,
        quality: '720p',
        format: 'mp4',
        headers: { 'User-Agent': USER_AGENT }
      };
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function getLACartoonsStreams(media, season = null, episode = null, config = {}) {
  // LACartoons es exclusivo de series animadas/caricaturas
  if (!season || !episode) return [];
  const maxStreams = config.maxWebStreamsPerProvider || 2;

  const ranked = await searchAndMatch(media, true, searchLACartoons);
  const match = ranked[0];
  if (!match || !match.href) return [];

  try {
    const seriesRes = await axios.get(match.href, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
    const $ = cheerio.load(seriesRes.data);

    let epUrl = null;
    $('ul.listas-de-episodion li a, ul.listas-de-episodios li a, .episodios li a').each((_, el) => {
      const $a = $(el);
      const href = $a.attr('href') || '';
      const text = $a.text().trim().toLowerCase();

      // Checar temporada en href ?t=1
      const tMatch = href.match(/[?&]t=(\d+)/i);
      const epSeason = tMatch ? parseInt(tMatch[1], 10) : 1;

      // Checar capitulo en texto: "Capitulo 1"
      const capMatch = text.match(/cap[ií]tulo\s*(\d+)/i);
      const epNum = capMatch ? parseInt(capMatch[1], 10) : null;

      if (epSeason === Number(season) && epNum === Number(episode)) {
        epUrl = href.startsWith('http') ? href : `${BASE_URL}${href}`;
        return false;
      }
    });

    if (!epUrl) return [];

    const epRes = await axios.get(epUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 4000 });
    const $ep = cheerio.load(epRes.data);

    const iframes = [];
    $ep('iframe').each((_, el) => {
      const src = $ep(el).attr('src');
      if (src && !iframes.includes(src)) iframes.push(src);
    });

    const streams = [];

    for (const src of iframes.slice(0, 4)) {
      if (isIpLockedServer(src)) continue;
      let resolved = null;
      let serverName = 'Directo';
      if (src.includes('embedorigin.cc')) {
        resolved = await resolveEmbedOrigin(src);
        serverName = 'EmbedOrigin';
      } else if (src.includes('ok.ru')) {
        resolved = await resolveOkRu(src);
        serverName = 'OkRu';
      } else if (src.includes('filelions') || src.includes('vidhide')) {
        resolved = await resolveVidhide(src);
        serverName = 'VidHide';
      } else if (src.includes('streamwish') || src.includes('vibuxer')) {
        resolved = await resolveStreamwish(src);
        serverName = 'StreamWish';
      } else if (isVoeServerUrl(src)) {
        resolved = await resolveVoe(src);
        serverName = 'VOE';
      }

      if (resolved && resolved.url) {
        const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 2000);
        if (alive) {
          const s = buildStreamObject({
            provider: 'lacartoons',
            serverName,
            url: resolved.url,
            quality: resolved.quality || '720p',
            language: 'latino',
            season,
            episode,
            headers: resolved.headers
          });
          streams.push(s);

          if (streams.length >= maxStreams) break;
        }
      }
    }

    return streams;
  } catch (_) {
    return [];
  }
}

module.exports = {
  getLACartoonsStreams
};
