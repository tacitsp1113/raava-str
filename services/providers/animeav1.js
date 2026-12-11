const axios = require('axios');
const { USER_AGENT, stripTags, toAbsoluteUrl, runAnimeSiteFlow } = require('../anime_helper');

const BASE = 'https://animeav1.com';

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
  const html = await fetchText(`${BASE}/catalogo?search=${encodeURIComponent(consulta)}`);
  if (!html) return [];
  return html.split(/<article/i).slice(1).map((art) => ({
    nombre: stripTags((art.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1]),
    url: toAbsoluteUrl((art.match(/<a[^>]+href=["']([^"']+)["']/i) || [])[1], BASE)
  })).filter((x) => x.nombre && x.url);
}

async function episodio(url, numero) {
  return `${url.replace(/\/+$/, '')}/${numero}`;
}

function unescapeStr(t) {
  try { return JSON.parse(`"${t}"`); } catch (_) { return t; }
}

async function enlaces(pagina) {
  const html = await fetchText(pagina, `${BASE}/`);
  const inicio = html.indexOf('embeds:');
  if (inicio < 0) return [];
  const zona = html.slice(inicio, inicio + 20000);
  const lista = [];
  const grupos = /(SUB|DUB)\s*:\s*\[([\s\S]*?)\]/g;
  let g;
  while ((g = grupos.exec(zona))) {
    const audio = g[1] === 'DUB' ? 'latino' : 'subtitulado';
    const patron = /url\s*:\s*"((?:[^"\\]|\\.)+)"/g;
    let m;
    while ((m = patron.exec(g[2]))) {
      const url = unescapeStr(m[1]);
      if (/^https?:\/\//i.test(url)) lista.push({ url, audio });
    }
  }
  return lista;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'animeav1', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
