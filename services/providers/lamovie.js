const axios = require('axios');
const { cleanTitle } = require('../tmdb');
const { rankCandidates, extractSearchQueries } = require('../matcher');
const { buildStreamObject } = require('../formatter');
const { resolveVimeos } = require('../extractors/vimeos');
const { resolveVoe } = require('../extractors/voe');
const { resolveVidhide, resolveStreamwish } = require('../extractors/vidhide');
const { isStreamAlive, isIpLockedServer } = require('../extractors/validator');

const BASE_URL = 'https://lamovie.org';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function searchLaMovie(query) {
  if (!query) return [];
  try {
    const res = await axios.get(`${BASE_URL}/wp-api/v1/search?q=${encodeURIComponent(query)}&postType=any&postsPerPage=26`, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
        'Referer': `${BASE_URL}/`
      },
      timeout: 5000
    });
    return Array.isArray(res.data?.data?.posts) ? res.data.data.posts : [];
  } catch (_) {
    return [];
  }
}

function findBestMatch(posts, media, isSeries = false) {
  if (!posts || posts.length === 0) return null;
  const normalized = posts.map(p => ({
    ...p,
    year: p.release_date ? parseInt(p.release_date.slice(0, 4), 10) : null,
    href: p.slug ? (isSeries ? `/serie/${p.slug}` : `/pelicula/${p.slug}`) : ''
  }));
  const ranked = rankCandidates(normalized, media, isSeries);
  return ranked.length > 0 ? ranked[0] : null;
}

async function getLaMovieStreams(media, season = null, episode = null, config = {}) {
  const isSeries = Boolean(season && episode);
  const maxStreams = config.maxWebStreamsPerProvider || 2;

  const queries = extractSearchQueries(media);
  let posts = [];
  for (const q of queries) {
    posts = await searchLaMovie(q);
    if (posts.length > 0) break;
  }

  const post = findBestMatch(posts, media, isSeries);
  if (!post || !post._id) return [];

  let targetPostId = post._id;

  if (isSeries) {
    try {
      const epRes = await axios.get(`${BASE_URL}/wp-api/v1/single/episodes/list?_id=${post._id}&season=${season}&page=1&postsPerPage=150`, {
        headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json', 'Referer': `${BASE_URL}/` },
        timeout: 4000
      });
      const episodes = epRes.data?.data?.posts;
      if (Array.isArray(episodes)) {
        const targetEp = episodes.find(e => Number(e.episode_number) === Number(episode) && Number(e.season_number || season) === Number(season));
        if (targetEp && targetEp._id) {
          targetPostId = targetEp._id;
        } else {
          return [];
        }
      } else {
        return [];
      }
    } catch (_) {
      return [];
    }
  }

  try {
    const playerRes = await axios.get(`${BASE_URL}/wp-api/v1/player?postId=${targetPostId}&demo=0`, {
      headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json', 'Referer': `${BASE_URL}/` },
      timeout: 4000
    });
    const embeds = Array.isArray(playerRes.data?.data?.embeds) ? playerRes.data.data.embeds : [];
    if (embeds.length === 0) return [];

    // Priorizar audio Latino
    const sortedEmbeds = embeds.sort((a, b) => {
      const aLat = (a.lang || '').toLowerCase().includes('latino') ? -1 : 1;
      const bLat = (b.lang || '').toLowerCase().includes('latino') ? -1 : 1;
      return aLat - bLat;
    });

    const streams = [];

    for (const embed of sortedEmbeds.slice(0, 5)) {
      if (!embed.url || typeof embed.url !== 'string' || isIpLockedServer(embed.url)) continue;
      const rawUrl = embed.url;

      let resolved = null;
      let serverName = 'Directo';

      try {
        if (rawUrl.includes('vimeos.net') || rawUrl.includes('vimeos.zip')) {
          serverName = 'Vimeos';
          resolved = await resolveVimeos(rawUrl);
        } else if (rawUrl.includes('voe.sx') || rawUrl.includes('repacklab.com') || rawUrl.includes('fraudulentwelfare.com')) {
          serverName = 'VOE';
          resolved = await resolveVoe(rawUrl);
        } else if (rawUrl.includes('filelions')) {
          serverName = 'FileLions';
          resolved = await resolveVidhide(rawUrl);
        } else if (rawUrl.includes('streamwish') || rawUrl.includes('vibuxer') || rawUrl.includes('swdyu')) {
          serverName = 'StreamWish';
          resolved = await resolveStreamwish(rawUrl);
        }

        if (resolved && resolved.url) {
          const alive = await isStreamAlive(resolved.url, resolved.headers || {}, 1500);
          if (alive) {
            const s = buildStreamObject({
              provider: 'lamovie',
              serverName,
              url: resolved.url,
              quality: resolved.quality || '1080p',
              language: embed.lang || 'latino',
              season,
              episode,
              headers: resolved.headers,
              subtitles: resolved.subtitles
            });
            streams.push(s);

            if (streams.length >= maxStreams) break;
          }
        }
      } catch (_) { }
    }

    return streams;
  } catch (_) {
    return [];
  }
}

module.exports = {
  getLaMovieStreams
};
