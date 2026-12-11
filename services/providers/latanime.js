const axios = require('axios');
const cheerio = require('cheerio');
const { USER_AGENT, decodeBase64Safe, toAbsoluteUrl, runAnimeSiteFlow } = require('../anime_helper');

const BASE = 'https://latanime.org';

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
  const html = await fetchText(`${BASE}/buscar?q=${encodeURIComponent(consulta)}`);
  if (!html) return [];
  const $ = cheerio.load(html);
  const lista = [];
  $('.col-6.my-3').each((_, el) => {
    const nombre = $(el).find('h3').text().trim();
    const href = $(el).find('a').attr('href') || '';
    const url = toAbsoluteUrl(href, BASE);
    if (nombre && url) lista.push({ nombre, url });
  });
  return lista;
}

async function episodio(url, numero) {
  const html = await fetchText(url);
  if (html) {
    const $ = cheerio.load(html);
    let found = '';
    $('a[href*="/ver/"]').each((_, el) => {
      if (found) return;
      const href = $(el).attr('href') || '';
      const m = href.match(/episodio-(\d+)\/?$/) || href.match(/-(\d+)\/?$/);
      if (m && Number(m[1]) === Number(numero)) {
        found = toAbsoluteUrl(href, BASE);
      }
    });
    if (found) return found;
  }
  return `${url.replace('/anime/', '/ver/').replace(/\/+$/, '')}-episodio-${numero}`;
}

function cleanDestination(u) {
  let d = String(u || '')
    .replace(/^https?:\/\/monoschinos2\.com\/reproductor\?url=/, '')
    .replace(/^https?:\/\/mojon\.latanime\.org\/aqua\/fn\?url=/, '');
  if (/^https?%3A/i.test(d)) {
    try { d = decodeURIComponent(d); } catch (_) {}
  }
  return d;
}

async function enlaces(pagina) {
  const html = await fetchText(pagina);
  if (!html) return [];
  const lista = [];
  const patron = /data-player=["']([^"']+)["']/gi;
  let m;
  while ((m = patron.exec(html))) {
    const destino = cleanDestination(decodeBase64Safe(m[1]));
    if (/^https?:\/\//i.test(destino)) lista.push({ url: destino });
  }
  return lista;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'latanime', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
