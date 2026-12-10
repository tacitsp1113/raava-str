const axios = require('axios');
const cheerio = require('cheerio');
const { searchAndMatch } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveVoe, isVoeServerUrl } = require('../extractors/voe');
const { resolveVimeos } = require('../extractors/vimeos');
const { resolveVidhide, resolveStreamwish } = require('../extractors/vidhide');
const { isStreamAlive } = require('../extractors/validator');

const BASE_URL = 'https://tioanime.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function resolveOkRu(url) {
  try {
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 4000 });
    const match = res.data.match(/data-options="([^"]+)"/);
    if (!match) return null;
    const decoded = match[1].replace(/&quot;/g, '"');
    const parsed = JSON.parse(decoded);
    const metadata = typeof parsed.flashvars?.metadata === 'string' ? JSON.parse(parsed.flashvars.metadata) : parsed.flashvars?.metadata;
    if (metadata?.hlsManifestUrl) {
      return { url: metadata.hlsManifestUrl, quality: '720p', headers: { 'User-Agent': USER_AGENT } };
    }
    if (Array.isArray(metadata?.videos) && metadata.videos.length > 0) {
      const best = metadata.videos[metadata.videos.length - 1];
      return { url: best.url, quality: '720p', headers: { 'User-Agent': USER_AGENT } };
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function searchTioanime(query) {
  if (!query) return [];
  try {
    const res = await axios.get(`${BASE_URL}/directorio?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': USER_AGENT, 'Referer': `${BASE_URL}/` },
      timeout: 6000
    });
    const $ = cheerio.load(res.data);
    const results = [];

    $('.animes article, article.anime').each((_, el) => {
      const title = $(el).find('h3.title').text().trim();
      const href = $(el).find('a').attr('href');
      if (title && href) {
        results.push({
          title,
          href: href.startsWith('http') ? href : `${BASE_URL}${href}`
        });
      }
    });

    return results;
  } catch (err) {
    return [];
  }
}

async function getTioanimeStreams(media, season = null, episode = null, config = {}) {
  const maxStreams = config.maxWebStreamsPerProvider || 2;
  const isSeries = Boolean(season && episode);
  const epNum = episode ? parseInt(episode, 10) : 1;

  const ranked = await searchAndMatch(media, isSeries, searchTioanime);
  const matched = ranked[0];
  if (!matched || !matched.href) return [];

  // In Tioanime anime urls look like: https://tioanime.com/anime/shingeki-no-kyojin
  // And episode urls look like: https://tioanime.com/ver/shingeki-no-kyojin-1
  const animeSlug = matched.href.split('/').filter(Boolean).pop();
  const episodeUrl = `${BASE_URL}/ver/${animeSlug}-${epNum}`;

  try {
    const epRes = await axios.get(episodeUrl, {
      headers: { 'User-Agent': USER_AGENT, 'Referer': matched.href },
      timeout: 6000
    });

    const html = typeof epRes.data === 'string' ? epRes.data : '';
    const videosMatch = html.match(/var\s+videos\s*=\s*(\[[\s\S]*?\]);/);
    if (!videosMatch) return [];

    let videoList = [];
    try {
      videoList = JSON.parse(videosMatch[1]);
    } catch (_) {
      const urls = html.matchAll(/https?:\/\/[^"'\s]+/g);
      for (const u of urls) {
        if (u[0].includes('voe') || u[0].includes('vimeos')) videoList.push(['', u[0]]);
      }
    }

    const supportedVideos = videoList.filter(v => {
      const url = Array.isArray(v) ? v[1] : v;
      return typeof url === 'string' && (
        isVoeServerUrl(url) || url.includes('vimeos') ||
        url.includes('ok.ru') || url.includes('streamwish') ||
        url.includes('vidhide') || url.includes('filelions') ||
        url.includes('vibuxer') || url.includes('peytonepre') ||
        url.includes('smoothpre') || url.includes('playnixes') ||
        url.includes('embedsb')
      );
    });

    const targets = supportedVideos.length > 0 ? supportedVideos : videoList.slice(0, 5);

    const promises = targets.slice(0, 4).map(async (v) => {
      const serverCode = Array.isArray(v) ? v[0] : '';
      const serverUrl = Array.isArray(v) ? v[1] : v;

      if (!serverUrl || typeof serverUrl !== 'string') return null;

      let resolved = null;
      let serverName = serverCode || 'AnimeDirect';

      if (isVoeServerUrl(serverUrl)) {
        serverName = 'VOE';
        resolved = await resolveVoe(serverUrl);
      } else if (serverUrl.includes('vimeos.net') || serverUrl.includes('vimeos.zip')) {
        serverName = 'Vimeos';
        resolved = await resolveVimeos(serverUrl);
      } else if (serverUrl.includes('ok.ru')) {
        serverName = 'OkRu';
        resolved = await resolveOkRu(serverUrl);
      } else if (serverUrl.includes('streamwish') || serverUrl.includes('vibuxer') || serverUrl.includes('swdyu')) {
        serverName = 'StreamWish';
        resolved = await resolveStreamwish(serverUrl);
      } else if (serverUrl.includes('vidhide') || serverUrl.includes('filelions') || serverUrl.includes('peytonepre') || serverUrl.includes('smoothpre') || serverUrl.includes('playnixes')) {
        serverName = serverUrl.includes('filelions') ? 'FileLions' : 'VidHide';
        resolved = await resolveVidhide(serverUrl);
      }

      if (!resolved || !resolved.url) return null;
      const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 1500);
      if (!alive) return null;

      return buildStreamObject({
        provider: 'tioanime',
        serverName,
        url: resolved.url,
        quality: resolved.quality || '720p',
        language: 'subtitulado',
        season: season || 1,
        episode: episode || 1,
        headers: resolved.headers,
        subtitles: resolved.subtitles
      });
    });

    const streams = (await Promise.all(promises)).filter(Boolean);
    return streams.slice(0, maxStreams);
  } catch (err) {
    return [];
  }
}

module.exports = {
  getTioanimeStreams
};
