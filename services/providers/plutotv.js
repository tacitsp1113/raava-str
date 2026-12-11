const axios = require('axios');
const { getRichTmdbDetails, getAllTitleCandidates, similarity } = require('../anime_helper');
const { buildStreamObject } = require('../formatter');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BOOT = 'https://boot.pluto.tv/v4/start';
const BUSQUEDA = 'https://service-media-search.clusters.pluto.tv';
const CATALOGO = 'https://service-vod.clusters.pluto.tv';
const COSTURA = 'https://cfd-v4-service-channel-stitcher-use1-1.prd.pluto.tv';
const COSTURA_DASH = 'https://cfd-v4-service-stitcher-dash-use1-1.prd.pluto.tv';
const LATAM = /^(latam|mx|ar|co|cl|pe|ve|ec|gt|cr|pa|do|uy|py|bo|hn|sv|ni|pr|cu)$/i;
const CABECERAS = { 'User-Agent': USER_AGENT, Referer: 'https://pluto.tv/', Origin: 'https://pluto.tv' };

function makeClientId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
}

async function fetchJson(url, headers = {}) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
      timeout: 5500
    });
    return res.data && typeof res.data === 'object' ? res.data : null;
  } catch (_) {
    return null;
  }
}

async function bootSession(clientId, extra = {}) {
  const params = new URLSearchParams({
    appName: 'web',
    appVersion: '9.18.0',
    deviceVersion: '137.0.0',
    deviceModel: 'web',
    deviceMake: 'chrome',
    deviceType: 'web',
    clientID: clientId,
    clientModelNumber: '1.0.0',
    serverSideAds: 'false',
    ...extra
  });
  return fetchJson(`${BOOT}?${params.toString()}`, { Referer: 'https://pluto.tv/', Origin: 'https://pluto.tv' });
}

function getId(x) {
  return String(x?.id || x?._id || '');
}

function getYear(x) {
  const m = `${x?.slug || ''} ${x?.name || ''}`.match(/(?:^|[-\s(])((?:19|20)\d{2})(?=$|[-\s)])/);
  return m ? m[1] : '';
}

function getPlutoType(x) {
  const t = String(x?.type || '').toLowerCase();
  if (/movie|film/.test(t)) return 'movie';
  if (/series|show|tv/.test(t)) return 'tv';
  return '';
}

function extractSearchList(r) {
  if (!r) return null;
  const raw = [r, r.data, r.results, r.items, r.data?.items, r.data?.results].find((x) => Array.isArray(x));
  return raw ? raw.map((x) => (x?.item ? x.item : x)).filter((x) => x && getId(x)) : null;
}

function pickCandidate(candidates, datos, tipo) {
  let best = null;
  let bestScore = 0;
  for (const c of candidates) {
    const pType = getPlutoType(c);
    if (pType && pType !== tipo) continue;
    let s = 0;
    for (const t of getAllTitleCandidates(datos)) {
      for (const variant of [c.name, String(c.name || '').split(/\s*[:|–—-]\s+/)[0]]) {
        s = Math.max(s, similarity(variant, t));
      }
    }
    const yr = getYear(c);
    if (yr && datos.anio) {
      s += Math.abs(Number(yr) - Number(datos.anio)) <= 1 ? 0.15 : -0.3;
    }
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best && bestScore >= 0.8 ? best : null;
}

async function searchPluto(datos, tipo, token) {
  const headers = { Authorization: `Bearer ${token}`, Referer: 'https://pluto.tv/', Origin: 'https://pluto.tv' };
  let responded = false;
  for (const t of getAllTitleCandidates(datos)) {
    const list = extractSearchList(await fetchJson(`${BUSQUEDA}/v1/search?q=${encodeURIComponent(t)}&limit=100`, headers));
    if (!list) continue;
    responded = true;
    const chosen = pickCandidate(list, datos, tipo);
    if (chosen) return chosen;
  }
  if (responded) return null;
  const cat = await fetchJson(`${CATALOGO}/v4/vod/categories?includeItems=true&offset=1000&page=1`, headers);
  const all = [];
  for (const c of cat?.categories || []) {
    for (const item of c.items || []) all.push(item);
  }
  return pickCandidate(all, datos, tipo);
}

function getStitchedPath(stitched) {
  if (!stitched) return '';
  if (typeof stitched.path === 'string') return stitched.path;
  const hls = (stitched.paths || []).find((p) => /hls/i.test(p.type || '') || /m3u8/i.test(p.path || ''));
  if (hls?.path) return hls.path;
  const u = (stitched.urls || []).find((p) => /hls/i.test(p.type || ''))?.url || stitched.urls?.[0]?.url || '';
  const m = u.match(/^https?:\/\/[^/]+(\/[^?#]+)/);
  return m ? m[1].replace(/^\/v2(?=\/stitch)/, '') : '';
}

function findEpisode(vod, season, episode) {
  const seasons = vod?.seasons || [];
  const t = seasons.find((x) => Number(x.number) === Number(season));
  if (t) {
    const e = (t.episodes || []).find((x) => Number(x.number) === Number(episode));
    if (e) return e;
  }
  if (seasons.length === 1 && Number(season) === 1) {
    return (seasons[0].episodes || [])[Number(episode) - 1] || null;
  }
  return null;
}

async function fetchVodDetails(clientId, id, tipo, token) {
  const sesion = await bootSession(clientId, { seriesIDs: id });
  const vod = (sesion?.VOD || sesion?.vod || [])[0];
  if (vod && getId(vod) === id && (tipo === 'movie' ? getStitchedPath(vod.stitched) : (vod.seasons || []).length)) {
    return { vod, sesion };
  }
  const headers = { Authorization: `Bearer ${token}`, Referer: 'https://pluto.tv/', Origin: 'https://pluto.tv' };
  if (tipo === 'movie') {
    const r = await fetchJson(`${CATALOGO}/v4/vod/items?ids=${encodeURIComponent(id)}`, headers);
    const item = (Array.isArray(r) ? r : r?.data || r?.items || [])[0];
    return item ? { vod: item, sesion: null } : null;
  }
  const r = await fetchJson(`${CATALOGO}/v4/vod/series/${encodeURIComponent(id)}/seasons?offset=1000&page=1`, headers);
  return r?.seasons?.length ? { vod: r, sesion: null } : null;
}

async function buildPlaybackUrl(ruta, sesion) {
  const token = sesion.sessionToken;
  const params = sesion.stitcherParams ? `${sesion.stitcherParams}&` : '';
  const customHost = String(sesion.servers?.stitcher || COSTURA).replace(/\/+$/, '');
  const path = ruta.startsWith('/v2/') ? ruta : `/v2${ruta.startsWith('/') ? '' : '/'}${ruta}`;
  for (const host of [...new Set([customHost, COSTURA, COSTURA_DASH])]) {
    const url = `${host}${path}?${params}jwt=${encodeURIComponent(token)}&masterJWTPassthrough=true`;
    try {
      const res = await axios.get(url, { headers: CABECERAS, timeout: 6000, responseType: 'text' });
      const text = typeof res.data === 'string' ? res.data : '';
      if (!/#EXTM3U/.test(text)) continue;
      let maxH = 0;
      for (const m of text.matchAll(/RESOLUTION=\d+x(\d+)/gi)) {
        maxH = Math.max(maxH, parseInt(m[1], 10));
      }
      const quality = maxH >= 2000 ? '4k' : maxH >= 1000 ? '1080p' : maxH >= 700 ? '720p' : maxH >= 460 ? '480p' : '720p';
      return { url, quality };
    } catch (_) {}
  }
  return null;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const tipo = mediaType === 'movie' ? 'movie' : 'tv';
    const datos = await getRichTmdbDetails(tmdbId, tipo);
    if (!datos) return [];

    const clientId = makeClientId();
    const sesion = await bootSession(clientId);
    if (!sesion?.sessionToken) return [];

    const chosen = await searchPluto(datos, tipo, sesion.sessionToken);
    if (!chosen) return [];

    const content = await fetchVodDetails(clientId, getId(chosen), tipo, sesion.sessionToken);
    if (!content) return [];

    const sNum = tipo === 'tv' ? Number(season) || 1 : null;
    const eNum = tipo === 'tv' ? Number(episode) || 1 : null;
    const target = tipo === 'movie' ? content.vod : findEpisode(content.vod, sNum, eNum);
    const ruta = getStitchedPath(target?.stitched);
    if (!ruta) return [];

    const activeSession = content.sesion?.sessionToken ? content.sesion : sesion;
    const video = await buildPlaybackUrl(ruta, activeSession);
    if (!video) return [];

    const region = String(activeSession.session?.activeRegion || activeSession.session?.countryCode || '');
    const nameStr = `${chosen.name || ''} ${target?.name || ''} ${target?.genre || ''}`;
    let language = 'latino';
    if (/subtitulad/i.test(nameStr)) language = 'subtitulado';
    else if (/^es$/i.test(region)) language = 'castellano';
    else if (!LATAM.test(region)) language = 'latino';

    return [
      buildStreamObject({
        provider: 'plutotv',
        serverName: 'Pluto TV',
        url: video.url,
        quality: video.quality,
        language,
        season: sNum,
        episode: eNum,
        headers: CABECERAS
      })
    ];
  } catch (_) {
    return [];
  }
}

module.exports = { getStreams };
