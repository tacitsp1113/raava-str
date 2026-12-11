const axios = require('axios');
const { cleanTitle } = require('../tmdb');
const {
  USER_AGENT,
  getRichTmdbDetails,
  getAnimeQueries,
  getAllTitleCandidates,
  similarity,
  detectAudioLabel,
  decodeBase64Safe,
  resolveAndFormatLinks
} = require('../anime_helper');

const BASE = 'https://doramasflix.co';
const GQL = 'https://doraflix.fluxcedene.net/api/gql';
const IDIOMAS = {
  37: 'castellano',
  38: 'latino',
  192: 'subtitulado',
  13109: 'subtitulado',
  13110: 'subtitulado',
  13111: 'subtitulado',
  13112: 'subtitulado'
};
const ACCION_PELICULA = '401316cb0a8d40ce7c6050c9eb9f73d896da2c8abf';

async function gqlQuery(operationName, query, variables) {
  try {
    const res = await axios.post(
      GQL,
      { operationName, variables, query },
      {
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/json; charset=utf-8',
          Accept: 'application/json',
          Origin: BASE,
          Referer: `${BASE}/`
        },
        timeout: 5500
      }
    );
    return res.data?.data || null;
  } catch (_) {
    return null;
  }
}

async function searchAll(input) {
  const d = await gqlQuery(
    'searchAll',
    `query searchAll($input: String!) {
      searchDorama(input: $input, limit: 10) { _id slug name name_es isTVShow }
      searchMovie(input: $input, limit: 10) { _id slug name name_es }
    }`,
    { input }
  );
  if (!d) return [];
  return [
    ...(d.searchDorama || []).map((x) => ({ ...x, pelicula: false })),
    ...(d.searchMovie || []).map((x) => ({ ...x, pelicula: true }))
  ];
}

async function pickMatch(datos, tipo) {
  let best = null;
  let bestScore = 0;
  const queries = [...new Set([...getAnimeQueries(datos), ...getAllTitleCandidates(datos)])].slice(0, 5);
  for (const q of queries) {
    const items = await searchAll(q);
    for (const x of items) {
      if ((tipo === 'movie') !== x.pelicula) continue;
      const s = Math.max(
        similarity(x.name, q),
        similarity(x.name_es, q),
        similarity(x.name, datos.titulo),
        similarity(x.name_es, datos.titulo)
      );
      if (s > bestScore) {
        bestScore = s;
        best = x;
      }
    }
    if (bestScore >= 1) break;
  }
  return bestScore >= 0.8 ? best : null;
}

async function getEpisodeLinks(serie, season, episode) {
  const d = await gqlQuery(
    'listEpisodesPagination',
    `query listEpisodesPagination($page: Int!, $serie_id: MongoID!, $season_number: Float!) {
      paginationEpisode(page: $page, perPage: 1000, sort: NUMBER_ASC, filter: {type_serie: "dorama", serie_id: $serie_id, season_number: $season_number}) {
        items { episode_number season_number slug }
      }
    }`,
    { serie_id: serie._id, season_number: season, page: 1 }
  );
  const items = d?.paginationEpisode?.items || [];
  const ep = items.find((x) => Number(x.episode_number) === Number(episode));
  if (!ep) return [];
  const l = await gqlQuery(
    'GetEpisodeLinks',
    `query GetEpisodeLinks($episode_slug: String!) {
      detailEpisode(filter: {slug: $episode_slug, type_serie: "dorama"}) { links_online }
    }`,
    { episode_slug: ep.slug }
  );
  return l?.detailEpisode?.links_online || [];
}

async function getMovieLinks(movie) {
  const d = await gqlQuery(
    'detailMovieExtra',
    `query detailMovieExtra($slug: String!) {
      detailMovie(filter: {slug: $slug}) { links_online }
    }`,
    { slug: movie.slug }
  );
  return d?.detailMovie?.links_online || [];
}

function base64Flex(t) {
  let s = String(t || '').replace(/-/g, '+').replace(/_/g, '/');
  s += '='.repeat((4 - (s.length % 4)) % 4);
  return Buffer.from(decodeBase64Safe(s), 'latin1').toString('utf8');
}

function unwrapShortener(url) {
  const m = String(url || '').match(/embedshortener\.co\/e\/([\w-]+\.([\w-]+)\.[\w-]+)/);
  if (!m) return null;
  try {
    const payload = JSON.parse(base64Flex(m[2]));
    const dest = base64Flex(payload.link);
    return /^https?:\/\//i.test(dest) ? { url: dest, server: String(payload.server || '') } : null;
  } catch (_) {
    return null;
  }
}

function resolveDest(link) {
  const unwrapped = unwrapShortener(link);
  return (unwrapped ? unwrapped.url : link).replace('https://uqload.to', 'https://uqload.co');
}

function parseFlightLines(text) {
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\w+:(\[[\s\S]*\])$/);
    if (!m) continue;
    try {
      const v = JSON.parse(m[1]);
      if (Array.isArray(v) && v.some((x) => x && typeof x === 'object' && x.link)) {
        return v.filter((x) => x && x.link);
      }
    } catch (_) {}
  }
  return [];
}

async function pageFallback(datos, tipo, season, episode) {
  for (const t of getAllTitleCandidates(datos)) {
    const slug = cleanTitle(t).replace(/\s+/g, '-');
    if (!slug) continue;
    try {
      if (tipo === 'tv') {
        const res = await axios.get(`${BASE}/capitulos/${slug}-${season}x${episode}`, {
          headers: { 'User-Agent': USER_AGENT, Referer: `${BASE}/` },
          timeout: 5000
        });
        const html = String(res.data || '');
        const list = [];
        const pj = /embedshortener\.co\/e\/[\w-]+\.[\w-]+\.[\w-]+/g;
        let m;
        while ((m = pj.exec(html))) {
          const open = unwrapShortener(m[0]);
          if (open) list.push({ url: open.url.replace('https://uqload.to', 'https://uqload.co'), audio: 'subtitulado', referer: `${BASE}/` });
        }
        if (list.length) return list;
      } else {
        const pagina = `${BASE}/peliculas/${slug}`;
        const res = await axios.get(pagina, { headers: { 'User-Agent': USER_AGENT, Referer: `${BASE}/` }, timeout: 5000 });
        const html = String(res.data || '');
        const id = (html.match(new RegExp(`\\\\"_id\\\\":\\\\"([a-f0-9]{24})\\\\",\\\\"name\\\\":\\\\"[^\\\\]*\\\\",\\\\"slug\\\\":\\\\"${slug}\\\\"`)) || [])[1];
        if (!id) continue;
        const flightRes = await axios.post(pagina, JSON.stringify([{ movie_id: id }]), {
          headers: {
            'User-Agent': USER_AGENT,
            'Content-Type': 'text/plain;charset=UTF-8',
            Accept: 'text/x-component',
            'Next-Action': ACCION_PELICULA,
            Referer: pagina,
            Origin: BASE
          },
          timeout: 5000
        });
        const list = parseFlightLines(flightRes.data)
          .map((x) => ({ url: resolveDest(x.link), audio: IDIOMAS[x.lang] || 'subtitulado', referer: `${BASE}/` }))
          .filter((x) => /^https?:\/\//i.test(x.url));
        if (list.length) return list;
      }
    } catch (_) {}
  }
  return [];
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const tipo = mediaType === 'movie' ? 'movie' : 'tv';
    const datos = await getRichTmdbDetails(tmdbId, tipo);
    if (!datos) return [];

    const sNum = tipo === 'tv' ? Number(season) || 1 : null;
    const eNum = tipo === 'tv' ? Number(episode) || 1 : null;

    let links = [];
    const match = await pickMatch(datos, tipo);
    if (match) {
      const raw = tipo === 'movie' ? await getMovieLinks(match) : await getEpisodeLinks(match, sNum, eNum);
      links = (Array.isArray(raw) ? raw : [])
        .filter((x) => x && x.link && /^https?:\/\//i.test(x.link))
        .map((x) => ({
          url: resolveDest(x.link),
          audio: IDIOMAS[x.lang] || detectAudioLabel(String(x.lang || '')) || 'subtitulado',
          referer: `${BASE}/`
        }));
    }

    if (!links.length) {
      links = await pageFallback(datos, tipo, sNum || 1, eNum || 1);
    }
    if (!links.length) return [];

    return await resolveAndFormatLinks(links, {
      providerId: 'doramasflix',
      season: sNum,
      episode: eNum,
      allowOkRu: true,
      maxStreams: 6
    });
  } catch (_) {
    return [];
  }
}

module.exports = { getStreams };
