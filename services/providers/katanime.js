const axios = require('axios');
const CryptoJS = require('crypto-js');
const { USER_AGENT, decodeHtmlEntities, stripTags, toAbsoluteUrl, runAnimeSiteFlow } = require('../anime_helper');

const BASE = 'https://katanime.net';
const CLAVE = 'hanabi';
const EVITAR = /mega\.nz|mega\.co|mediafire|1fichier|youtube|youtu\.be/i;

async function fetchText(url, referer = `${BASE}/`) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: referer },
      timeout: 5000
    });
    return typeof res.data === 'string' ? res.data : '';
  } catch (_) {
    return '';
  }
}

function parseResults(html) {
  const vistas = new Map();
  const patron = /<a\b[^>]*href=["']((?:https?:\/\/[^"']*katanime\.[a-z]+)?\/anime\/[^"'#?]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = patron.exec(String(html || '')))) {
    const url = toAbsoluteUrl(m[1], BASE).replace(/\/?$/, '/');
    const tag = m[0].slice(0, m[0].indexOf('>') + 1);
    const nombre = decodeHtmlEntities((tag.match(/title=["']([^"']+)["']/i) || [])[1] || (m[2].match(/alt=["']([^"']+)["']/i) || [])[1] || stripTags(m[2]))
      .replace(/\s+Anime$/i, '')
      .trim();
    if (!nombre) continue;
    const prev = vistas.get(url);
    if (prev && prev.length >= nombre.length) continue;
    vistas.set(url, nombre);
  }
  return [...vistas.entries()].map(([url, nombre]) => ({ url, nombre }));
}

function buildVariants(consulta) {
  const limpio = String(consulta || '').replace(/[:\-–—_.,;!?¡¿'"()[\]/\\]+/g, ' ').replace(/\s+/g, ' ').trim();
  const words = limpio.split(' ').filter(Boolean);
  const lista = [limpio];
  if (words.length > 3) lista.push(words.slice(0, 3).join(' '));
  if (words.length > 2) lista.push(words.slice(0, 2).join(' '));
  return [...new Set(lista.filter((x) => x.length >= 3))];
}

async function buscar(consulta) {
  for (const q of buildVariants(consulta)) {
    const html = await fetchText(`${BASE}/buscar?q=${encodeURIComponent(q).replace(/%20/g, '+')}`);
    if (!html) return [];
    const cut = html.search(/Resultados de la b[uú]squeda/i);
    const lista = parseResults(cut >= 0 ? html.slice(cut) : html);
    if (lista.length) return lista;
  }
  return [];
}

async function episodio(url, numero) {
  const nombre = url.replace(/\/+$/, '').split('/').pop();
  return `${BASE}/capitulo/${nombre}-${numero}/`;
}

function deriveEvpKey(salt) {
  const pass = CryptoJS.enc.Utf8.parse(CLAVE);
  let block = CryptoJS.lib.WordArray.create();
  let total = CryptoJS.lib.WordArray.create();
  while (total.sigBytes < 48) {
    block = CryptoJS.MD5(block.clone().concat(pass).concat(salt));
    total = total.concat(block);
  }
  const words = total.words.slice(0, 12);
  return {
    key: CryptoJS.lib.WordArray.create(words.slice(0, 8), 32),
    iv: CryptoJS.lib.WordArray.create(words.slice(8, 12), 16)
  };
}

function decryptPlayerVar(html) {
  const crudo = (String(html || '').match(/var\s+e\s*=\s*'([^']+)'/) || [])[1];
  if (!crudo) return '';
  try {
    const j = JSON.parse(crudo.replace(/\\\//g, '/'));
    const salt = CryptoJS.enc.Hex.parse(j.s);
    const derived = deriveEvpKey(salt);
    const iv = j.iv ? CryptoJS.enc.Hex.parse(j.iv) : derived.iv;
    const plain = CryptoJS.AES.decrypt(
      { ciphertext: CryptoJS.enc.Base64.parse(j.ct) },
      derived.key,
      { iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 }
    ).toString(CryptoJS.enc.Utf8);
    const val = JSON.parse(plain);
    return typeof val === 'string' ? val : '';
  } catch (_) {
    return '';
  }
}

async function enlaces(pagina) {
  const html = await fetchText(pagina);
  if (!html) return [];
  const fichas = new Set();
  for (const m of html.matchAll(/reproductor\?url=([A-Za-z0-9%+\/=_-]+)/g)) fichas.add(m[1]);
  for (const m of html.matchAll(/["'](eyJpdiI[A-Za-z0-9%+\/=_-]{20,})["']/g)) fichas.add(m[1]);

  const urls = await Promise.all(
    [...fichas].slice(0, 8).map(async (ficha) => {
      const val = /%/.test(ficha) ? ficha : encodeURIComponent(ficha);
      const h = await fetchText(`${BASE}/reproductor?url=${val}`, pagina);
      return decryptPlayerVar(h);
    })
  );

  const seen = new Set();
  return urls
    .filter((u) => /^https?:\/\//i.test(u) && !EVITAR.test(u) && !seen.has(u) && seen.add(u))
    .map((url) => ({ url, referer: `${BASE}/` }));
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'katanime', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
