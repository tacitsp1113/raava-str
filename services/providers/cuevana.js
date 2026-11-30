const axios = require('axios');
const { cleanTitle } = require('../tmdb');
const { rankCandidates, extractSearchQueries } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveVoe } = require('../extractors/voe');
const { resolveVimeos } = require('../extractors/vimeos');
const { resolveVidhide, resolveStreamwish } = require('../extractors/vidhide');
const { isStreamAlive, isIpLockedServer } = require('../extractors/validator');

const DOMAINS = ['https://cuevana3.sc', 'https://cuevana.ch'];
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

async function searchCuevana(query, baseUrl = DOMAINS[0]) {
  if (!query) return [];
  try {
    const res = await axios.get(`${baseUrl}/wp-json/cuevana/v1/search?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': USER_AGENT, 'Referer': `${baseUrl}/` },
      timeout: 6000
    });
    return Array.isArray(res.data?.data) ? res.data.data : [];
  } catch (err) {
    return [];
  }
}

function findBestMatch(items, media, isSeries = false) {
  const normalized = items.map(it => ({
    ...it,
    year: it.info?.year ? parseInt(it.info.year, 10) : null,
    href: it.link
  }));
  const ranked = rankCandidates(normalized, media, isSeries);
  return ranked.length > 0 ? ranked[0] : null;
}

async function resolveEmbedUrl(embedUrl, lang, baseUrl, media = null, season = null, episode = null) {
  if (!embedUrl || isIpLockedServer(embedUrl)) return null;
  let targetUrl = embedUrl;

  try {
    const pageRes = await axios.get(embedUrl, {
      headers: { 'User-Agent': USER_AGENT, 'Referer': `${baseUrl}/` },
      timeout: 5000,
      maxRedirects: 3
    });

    const pageHtml = typeof pageRes.data === 'string' ? pageRes.data : '';
    const redirectMatch = pageHtml.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/i) ||
                          pageHtml.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/i);
    if (redirectMatch) {
      targetUrl = redirectMatch[1];
    }
  } catch (_) {}

  if (isIpLockedServer(targetUrl)) return null;
  const fixed = fixHostsLinks(targetUrl);
  if (isIpLockedServer(fixed)) return null;

  let resolved = null;
  let server = 'Directo';

  if (fixed.includes('voe.sx') || fixed.includes('cloudwindow-route') || fixed.includes('voe-network')) {
    server = 'VOE';
    resolved = await resolveVoe(fixed);
  } else if (fixed.includes('vimeos.net') || fixed.includes('vimeos.zip')) {
    server = 'Vimeos';
    resolved = await resolveVimeos(fixed);
  } else if (fixed.includes('filelions')) {
    server = 'FileLions';
    resolved = await resolveVidhide(fixed);
  } else if (fixed.includes('streamwish') || fixed.includes('vibuxer') || fixed.includes('swdyu') || fixed.includes('hglink')) {
    server = 'StreamWish';
    resolved = await resolveStreamwish(fixed);
  }

  if (!resolved || !resolved.url) return null;

  const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 1500);
  if (!alive) return null;

  return buildStreamObject({
    provider: 'cuevana',
    serverName: server,
    url: resolved.url,
    quality: resolved.quality || '1080p',
    language: lang || 'latino',
    season,
    episode,
    headers: resolved.headers,
    subtitles: resolved.subtitles
  });
}

async function getCuevanaStreams(media, season = null, episode = null, config = {}) {
  const maxStreams = config.maxWebStreamsPerProvider || 2;
  const isSeries = Boolean(season && episode);
  const baseUrl = DOMAINS[0];

  const queries = extractSearchQueries(media);
  let items = [];
  for (const q of queries) {
    items = await searchCuevana(q, baseUrl);
    if (items.length > 0) break;
  }

  const matched = findBestMatch(items, media, isSeries);
  if (!matched || !matched.link) return [];

  const idMatch = matched.link.match(/(?:peliculas|series)-online\/(\d+)/i) || matched.link.match(/\/(\d+)/);
  if (!idMatch) return [];
  const pid = idMatch[1];

  let playerEndpoint = `${baseUrl}/wp-json/cuevana/v1/player/${pid}`;
  if (isSeries) {
    playerEndpoint = `${baseUrl}/wp-json/cuevana/v1/episode/${pid}/${season}/${episode}`;
  }

  try {
    const res = await axios.get(playerEndpoint, {
      headers: { 'User-Agent': USER_AGENT, 'Referer': `${baseUrl}/` },
      timeout: 6000
    });

    const embeds = Array.isArray(res.data?.data?.embeds) ? res.data.data.embeds : [];
    if (embeds.length === 0) return [];

    const streamPromises = embeds.slice(0, 4).map(e => {
      const lang = /latin/i.test(e.audio || '') ? 'Latino' : (e.audio || 'Latino');
      return resolveEmbedUrl(e.url, lang, baseUrl, media, season, episode);
    });

    const streams = (await Promise.all(streamPromises)).filter(Boolean);
    return streams.slice(0, maxStreams);
  } catch (err) {
    return [];
  }
}

module.exports = {
  getCuevanaStreams
};
