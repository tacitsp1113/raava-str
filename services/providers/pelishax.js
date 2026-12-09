const axios = require('axios');
const cheerio = require('cheerio');
const { resolveVimeos } = require('../extractors/vimeos');
const { resolveVidhide, resolveStreamwish } = require('../extractors/vidhide');
const { resolveFilemoon } = require('../extractors/filemoon');
const { resolveVoe, isVoeServerUrl } = require('../extractors/voe');
const { isStreamAlive, inspectHlsMaster, isIpLockedServer } = require('../extractors/validator');

const BASE_URL = 'https://pelishaxpro.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const VIDHIDE_RE = /vidhide|peytonepre|smoothpre|mivalyo|dhtpre|dintezuvio|dinisglows|minochinos|filelions|ryderjet|dramiyos/i;
const STREAMWISH_RE = /streamwish|playnixes|vibuxer|hglink|hlswish|strwish|wishembed|wishfast|hanerix|swdyu|cybervynx|dumbalag/i;
const FILEMOON_RE = /filemoon|byse|moonembed|moonalu/i;
const VIMEOS_RE = /vimeos|vimeus/i;
const GOODSTREAM_RE = /goodstream/i;

/**
 * Classifies PelisHax data-lang labels:
 * - Discards (returns null) when the ONLY language is pure Castellano.
 * - Keeps Latino (including Latino+Castellano combined and Dual MX) and Subtitulado.
 */
function classifyPelisHaxLanguage(rawLang) {
  const l = String(rawLang || '').trim().toLowerCase();
  if (!l) return 'latino';

  const hasLatino = /latino|\blat\b|\bmx\b|🇲🇽/i.test(l);
  const hasCastellano = /castellano|espa[ñn]a|🇪🇸/i.test(l);
  const hasDual = /\bdual\b/i.test(l);
  const hasSub = /sub|vose|ingl|english|🇺🇸/i.test(l);

  if (hasLatino) return 'latino';
  if (hasDual && !hasCastellano) return 'latino';
  if (hasCastellano) return null;
  if (hasSub) return 'subtitulado';
  return 'latino';
}

function detectServerLabel(url) {
  if (VIMEOS_RE.test(url)) return 'Vimeos';
  if (STREAMWISH_RE.test(url)) return 'StreamWish';
  if (VIDHIDE_RE.test(url)) return 'VidHide';
  if (FILEMOON_RE.test(url)) return 'Filemoon';
  if (isVoeServerUrl(url)) return 'VOE';
  if (GOODSTREAM_RE.test(url)) return 'GoodStream';
  return 'Directo';
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(null), ms))
  ]);
}

async function resolveGoodstream(url) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': UA, Referer: 'https://goodstream.one/' },
      timeout: 5000
    });
    const m = String(res.data).match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
    if (!m) return null;
    return {
      url: m[1],
      quality: '1080p',
      headers: { 'User-Agent': UA, Referer: url, Origin: 'https://goodstream.one' }
    };
  } catch (_) {
    return null;
  }
}

async function resolveServerEntry(entry, pageUrl) {
  const { url, language } = entry;
  if (!url || isIpLockedServer(url)) return null;

  const serverName = detectServerLabel(url);
  let resolved = null;

  if (VIMEOS_RE.test(url)) {
    resolved = await resolveVimeos(url, pageUrl);
  } else if (STREAMWISH_RE.test(url)) {
    resolved = await resolveStreamwish(url, pageUrl);
  } else if (VIDHIDE_RE.test(url)) {
    resolved = await resolveVidhide(url, pageUrl);
  } else if (FILEMOON_RE.test(url)) {
    resolved = await withTimeout(resolveFilemoon(url), 9500);
  } else if (isVoeServerUrl(url)) {
    resolved = await resolveVoe(url);
  } else if (GOODSTREAM_RE.test(url)) {
    resolved = await resolveGoodstream(url);
  } else if (/\.(m3u8|mp4)(\?|$)/i.test(url)) {
    resolved = {
      url,
      quality: '1080p',
      headers: { 'User-Agent': UA, Referer: `${BASE_URL}/` }
    };
  }

  if (!resolved || !resolved.url || isIpLockedServer(resolved.url)) return null;

  const hdrs = resolved.headers || { 'User-Agent': UA };
  const alive = await isStreamAlive(resolved.url, hdrs, 2000);
  if (!alive) return null;

  let quality = resolved.quality || '1080p';
  if (resolved.url.includes('.m3u8')) {
    const info = await inspectHlsMaster(resolved.url, hdrs, 1600);
    if (info.quality) quality = info.quality;
  }

  return {
    name: `PelisHax (${serverName})`,
    title: serverName,
    provider: 'pelishax',
    url: resolved.url,
    quality,
    language,
    headers: hdrs,
    subtitles: Array.isArray(resolved.subtitles) ? resolved.subtitles : []
  };
}

async function getStreams(tmdbId, mediaType = 'movie', season, episode) {
  if (!tmdbId) return [];

  const isTv = mediaType === 'tv' || mediaType === 'series';
  const pageUrl = isTv
    ? `${BASE_URL}/tv/${tmdbId}/${parseInt(season, 10) || 1}/${parseInt(episode, 10) || 1}`
    : `${BASE_URL}/movies/${tmdbId}`;

  try {
    const res = await axios.get(pageUrl, {
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-MX,es;q=0.9'
      },
      timeout: 5500
    });

    const html = res.data;
    if (typeof html !== 'string' || !html) return [];

    const $ = cheerio.load(html);
    const entries = [];
    const seenEmbeds = new Set();

    $('.server-item[data-link], li[data-link]').each((_, el) => {
      const link = ($(el).attr('data-link') || '').trim();
      const rawLang = ($(el).attr('data-lang') || '').trim();
      if (!link || !/^https?:\/\//i.test(link)) return;
      if (seenEmbeds.has(link)) return;

      const language = classifyPelisHaxLanguage(rawLang);
      if (!language) return;

      seenEmbeds.add(link);
      entries.push({ url: link, language });
    });

    if (entries.length === 0) return [];

    const settled = await Promise.allSettled(
      entries.map((entry) => resolveServerEntry(entry, pageUrl))
    );

    const results = [];
    const seenStreams = new Set();
    for (const item of settled) {
      if (item.status !== 'fulfilled' || !item.value || !item.value.url) continue;
      if (seenStreams.has(item.value.url)) continue;
      seenStreams.add(item.value.url);
      results.push(item.value);
    }

    return results;
  } catch (_) {
    return [];
  }
}

module.exports = {
  getStreams,
  classifyPelisHaxLanguage
};
