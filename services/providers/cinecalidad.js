const axios = require('axios');
const cheerio = require('cheerio');
const { matchEpisode, rankCandidates, searchAndMatch } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveVimeos } = require('../extractors/vimeos');
const { resolveVoe } = require('../extractors/voe');
const { resolveVidhide, resolveStreamwish } = require('../extractors/vidhide');
const { isStreamAlive, isIpLockedServer } = require('../extractors/validator');

const BASES = ['https://www.cinecalidad.am', 'https://cinecalidad.ro'];
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function fixHostsLinks(url) {
  if (!url) return '';
  return url
    .replace('https://hglink.to', 'https://streamwish.to')
    .replace('https://swdyu.com', 'https://streamwish.to')
    .replace('https://cybervynx.com', 'https://streamwish.to')
    .replace('https://dumbalag.com', 'https://streamwish.to')
    .replace('https://mivalyo.com', 'https://vidhidepro.com')
    .replace('https://dinisglows.com', 'https://vidhidepro.com')
    .replace('https://dhtpre.com', 'https://vidhidepro.com')
    .replace('https://filemoon.link', 'https://filemoon.sx');
}

async function searchCinecalidad(base, query) {
  if (!query) return [];

  try {
    const res = await axios.get(`${base}/?s=${encodeURIComponent(query)}`, {
      headers: {
        'User-Agent': USER_AGENT,
        'Referer': `${base}/`
      },
      timeout: 5000
    });

    const $ = cheerio.load(res.data);
    const results = [];

    $('article.item, .item.movies').each((_, el) => {
      const $el = $(el);
      // Evitar enlaces de publicidad base64 y buscar el enlace real
      const linkEl = $el.find('a[href*="/ver-pelicula/"], a[href*="/pelicula/"], a[href*="/ver-serie/"], a[href*="/serie/"], a').filter((_, a) => {
        const href = $(a).attr('href') || '';
        return href.startsWith('http') && !href.includes('analytics') && !href.includes('#aHR0c');
      }).first();

      const href = linkEl.attr('href');
      const title = $el.find('.in_title, .title, img[alt]').first().attr('alt') || $el.find('.in_title, .title').first().text().trim() || linkEl.text().trim();
      const yearText = $el.find('.metadata span, .year, span').text();
      const yearMatch = yearText.match(/\b(19\d\d|20\d\d)\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

      if (title && href) {
        results.push({ title, href, year });
      }
    });

    return results;
  } catch (err) {
    return [];
  }
}

// Clasificación de prioridad de servidores: VOE > StreamWish > Vimeos > Otros
function getCinecalidadTier(url) {
  if (url.includes('voe.sx') || url.includes('cloudwindow-route') || url.includes('voe-network') || url.includes('repacklab.com')) return 1;
  if (url.includes('streamwish') || url.includes('swdyu') || url.includes('vibuxer')) return 2;
  if (url.includes('vimeos.net') || url.includes('vimeos.zip')) return 3;
  return 4;
}

async function resolveOption(optionUrl, media = null, season = null, episode = null) {
  if (!optionUrl || typeof optionUrl !== 'string' || isIpLockedServer(optionUrl)) return null;
  const fixedUrl = fixHostsLinks(optionUrl.trim());
  if (isIpLockedServer(fixedUrl)) return null;
  if (fixedUrl.includes('youtube.com') || fixedUrl.includes('youtu.be')) return null;

  let resolved = null;
  let serverName = 'Directo';

  if (fixedUrl.includes('voe.sx') || fixedUrl.includes('cloudwindow-route') || fixedUrl.includes('voe-network') || fixedUrl.includes('repacklab.com')) {
    serverName = 'VOE';
    resolved = await resolveVoe(fixedUrl);
  } else if (fixedUrl.includes('vimeos.net') || fixedUrl.includes('vimeos.zip')) {
    serverName = 'Vimeos';
    resolved = await resolveVimeos(fixedUrl);
  } else if (fixedUrl.includes('streamwish') || fixedUrl.includes('vibuxer') || fixedUrl.includes('swdyu')) {
    serverName = 'StreamWish';
    resolved = await resolveStreamwish(fixedUrl);
  } else if (fixedUrl.includes('filelions')) {
    serverName = 'FileLions';
    resolved = await resolveVidhide(fixedUrl);
  }

  if (!resolved || !resolved.url) return null;

  const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 1800);
  if (!alive) return null;

  return buildStreamObject({
    provider: 'cinecalidad',
    serverName,
    url: resolved.url,
    quality: resolved.quality || '1080p',
    language: 'latino',
    season,
    episode,
    headers: resolved.headers,
    subtitles: resolved.subtitles
  });
}

function toSlug(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

async function findDirectSlugCandidates(base, media, isSeries) {
  const slugs = [...new Set([toSlug(media.title), toSlug(media.originalTitle)].filter(Boolean))].slice(0, 2);
  const pathPrefix = isSeries ? 'ver-serie' : 'ver-pelicula';

  for (const slug of slugs) {
    const directUrl = `${base}/${pathPrefix}/${slug}/`;
    try {
      const res = await axios.get(directUrl, {
        headers: { 'User-Agent': USER_AGENT, 'Referer': `${base}/` },
        timeout: 4500
      });
      if (typeof res.data !== 'string') continue;
      const $ = cheerio.load(res.data);
      const rawH1 = $('h1.entry-title, .single_title, main h1, article h1').first().text().trim();
      const rawTitleTag = $('title').text()
        .replace(/\s*\|.*$/, '')
        .replace(/\s*-\s*Cinecalidad.*$/i, '')
        .replace(/^Ver\s+/i, '')
        .replace(/\s+Online\s+Gratis\s+HD$/i, '')
        .trim();
      const pageTitle = (rawH1 && !/^cinecalidad$/i.test(rawH1)) ? rawH1 : rawTitleTag;
      const yearText = $('.info, .single_info, .meta, .date').text();
      const yearMatch = yearText.match(/\b(19\d\d|20\d\d)\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

      const validated = rankCandidates([{ title: pageTitle, href: directUrl, year }], media, isSeries);
      if (validated.length > 0) {
        return validated;
      }
    } catch (_) {}
  }

  return [];
}

async function getCinecalidadStreams(media, season = null, episode = null, config = {}) {
  const maxStreams = config.maxWebStreamsPerProvider || 2;
  const isSeries = Boolean(season && episode);

  for (const base of BASES) {
    try {
      let rankedResults = await searchAndMatch(media, isSeries, (q) => searchCinecalidad(base, q));
      if (rankedResults.length === 0) {
        rankedResults = await findDirectSlugCandidates(base, media, isSeries);
      }
      if (rankedResults.length === 0) continue;

      let foundEpUrl = null;
      let targetUrl = rankedResults[0].href;

      // Navegación para episodios de series: iterar solo sobre candidatos aprobados por rankCandidates
      if (isSeries) {
        for (const cand of rankedResults) {
          if (!cand || !cand.href) continue;
          try {
            const showRes = await axios.get(cand.href, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
            const $ = cheerio.load(showRes.data);

            $('div.se-c div.se-a ul.episodios li, .episodios li').each((_, el) => {
              const epText = $(el).text();
              const epLink = $(el).find('a').attr('href') || '';
              if (matchEpisode(epText, epLink, season, episode)) {
                if (epLink) foundEpUrl = epLink;
              }
            });

            if (foundEpUrl) {
              targetUrl = foundEpUrl;
              break;
            }
          } catch (_) {}
        }
        if (!foundEpUrl) continue;
      }

      const pageRes = await axios.get(targetUrl, { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 });
      const $ = cheerio.load(pageRes.data);
      const options = [];

      $('.linklist ul li[data-option], ul#playeroptionsul li[data-option], li.dooplay_player_option[data-option]').each((_, el) => {
        const opt = $(el).attr('data-option');
        if (opt && !options.includes(opt) && !opt.includes('youtube')) {
          options.push(opt);
        }
      });

      if (options.length === 0) continue;

      // Priorizar VOE (8.5+ Mbps) por encima de Vimeos
      options.sort((a, b) => getCinecalidadTier(a) - getCinecalidadTier(b));

      const streamPromises = options.slice(0, 4).map(opt => resolveOption(opt, media, season, episode));
      const streams = (await Promise.all(streamPromises)).filter(Boolean);

      if (streams.length > 0) {
        return streams.slice(0, maxStreams);
      }
    } catch (err) {
      continue;
    }
  }

  return [];
}

module.exports = {
  getCinecalidadStreams
};
