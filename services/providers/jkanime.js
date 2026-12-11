const axios = require('axios');
const { cleanTitle } = require('../tmdb');
const {
  USER_AGENT,
  decodeBase64Safe,
  detectAudioLabel,
  stripTags,
  toAbsoluteUrl,
  runAnimeSiteFlow
} = require('../anime_helper');

const BASE = 'https://jkanime.net';
const IDIOMAS = { 1: 'subtitulado', 3: 'latino' };

async function fetchText(url, referer = `${BASE}/`) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: referer },
      timeout: 5500
    });
    return typeof res.data === 'string' ? res.data : '';
  } catch (_) {
    return '';
  }
}

async function buscar(consulta) {
  let html = await fetchText(`${BASE}/buscar/${encodeURIComponent(consulta)}`);
  if (!/anime__item/i.test(html)) {
    html = await fetchText(`${BASE}/buscar/${encodeURIComponent(cleanTitle(consulta).replace(/\s+/g, '_'))}/`);
  }
  if (!html) return [];
  const lista = [];
  for (const item of html.split(/class=["'][^"']*\banime__item\b/i).slice(1)) {
    const nombre = stripTags((item.match(/<h5[^>]*>([\s\S]*?)<\/h5>/i) || item.match(/class=["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:h\d|div|a|span)>/i) || [])[1]);
    const href = (item.match(/<a[^>]+href=["']([^"']+)["']/i) || [])[1];
    const url = toAbsoluteUrl(href, BASE);
    if (nombre && url) lista.push({ nombre, url });
  }
  return lista;
}

async function episodio(url, numero) {
  return `${url.replace(/\/+$/, '')}/${numero}/`;
}

async function nozomi(enlaceUm2, pagina) {
  try {
    const html = await fetchText(enlaceUm2, pagina);
    const valor = (html.match(/<form[\s\S]*?<input[^>]+value=["']([^"']+)["']/i) || [])[1];
    if (!valor) return null;

    const r = await axios.post(`${BASE}/gsplay/redirect_post.php`, `data=${encodeURIComponent(valor)}`, {
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: BASE,
        Referer: enlaceUm2
      },
      maxRedirects: 0,
      validateStatus: (s) => s >= 200 && s < 400,
      timeout: 4500
    });
    const destino = r?.headers?.location;
    if (!destino) return null;
    const clave = destino.split('#').pop();
    const dRes = await axios.post(`${BASE}/gsplay/api.php`, `v=${encodeURIComponent(clave)}`, {
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Origin: BASE,
        Referer: `${BASE}/gsplay/player.html`
      },
      timeout: 4500
    });
    return dRes.data?.file ? { url: dRes.data.file } : null;
  } catch (_) {
    return null;
  }
}

async function desu(enlace, pagina) {
  const html = await fetchText(enlace, pagina);
  const video = (html.match(/https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*/) || [])[0];
  if (!video) return null;
  return {
    url: video,
    servidor: 'Desu',
    directo: true,
    calidad: '720p',
    headers: { Referer: `${BASE}/`, 'User-Agent': USER_AGENT }
  };
}

async function xtreme(enlace, pagina) {
  try {
    const r = await axios.get(enlace, {
      headers: { 'User-Agent': USER_AGENT, Referer: pagina },
      maxRedirects: 0,
      validateStatus: (s) => s >= 200 && s < 400,
      timeout: 4500
    });
    const destino = r?.headers?.location;
    return destino && /^https?:\/\//i.test(destino)
      ? { url: destino, servidor: 'Xtreme S', directo: true, calidad: '720p', headers: { 'User-Agent': USER_AGENT } }
      : null;
  } catch (_) {
    return null;
  }
}

function corregir(src) {
  return String(src || '')
    .replace(/^(?:https?:\/\/jkanime\.net)?\/jkokru\.php\?u=/, 'https://ok.ru/videoembed/')
    .replace(/^(?:https?:\/\/jkanime\.net)?\/jkvmixdrop\.php\?u=/, 'https://mixdrop.co/e/')
    .replace(/^(?:https?:\/\/jkanime\.net)?\/jk\.php\?u=/, `${BASE}/`);
}

async function enlaces(pagina) {
  const html = await fetchText(pagina);
  if (!html) return [];
  const lista = [];
  const servidores = (html.match(/var servers = (\[[\s\S]*?\]);/) || [])[1];
  if (servidores) {
    try {
      for (const s of JSON.parse(servidores)) {
        const url = decodeBase64Safe(s.remote);
        if (/^https?:\/\//i.test(url)) {
          lista.push({ url, audio: IDIOMAS[s.lang] || detectAudioLabel(s.lang) });
        }
      }
    } catch (_) {}
  }

  const marcos = [];
  const patron = /<iframe[^>]+src=["']([^"']+)["']/gi;
  let m;
  while ((m = patron.exec(html))) marcos.push(toAbsoluteUrl(corregir(m[1]), BASE));

  const extra = await Promise.all(
    [...new Set(marcos)].map(async (u) => {
      if (/um2\.php/.test(u)) return nozomi(u, pagina);
      if (/\/um\.php/.test(u)) return desu(u, pagina);
      if (/jkmedia/.test(u)) return xtreme(u, pagina);
      return { url: u };
    })
  );
  return lista.concat(extra.filter(Boolean));
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'jkanime', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
