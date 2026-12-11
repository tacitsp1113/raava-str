const axios = require('axios');
const { USER_AGENT, stripTags, toAbsoluteUrl, runAnimeSiteFlow } = require('../anime_helper');

const BASE = 'https://www.mundodonghua.com';

async function fetchText(url, headers = {}) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: `${BASE}/`, ...headers },
      timeout: 5500
    });
    return typeof res.data === 'string' ? res.data : '';
  } catch (_) {
    return '';
  }
}

function unpackPacker(html) {
  let out = String(html || '');
  const re = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('([\s\S]*?)',\s*(\d+),\s*(\d+),\s*'([\s\S]*?)'\.split\('\|'\)/g;
  let m;
  while ((m = re.exec(out))) {
    try {
      const payload = m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
      const radix = Number(m[2]);
      let count = Number(m[3]);
      const symtab = m[4].split('|');
      const encode = (c) =>
        (c < radix ? '' : encode(parseInt(c / radix, 10))) +
        ((c % radix) > 35 ? String.fromCharCode((c % radix) + 29) : (c % radix).toString(36));
      const dict = {};
      while (count--) dict[encode(count)] = symtab[count] || encode(count);
      out += '\n' + payload.replace(/\b\w+\b/g, (w) => dict[w] || w);
    } catch (_) {}
  }
  return out;
}

async function buscar(consulta) {
  const [a, b] = await Promise.all([
    fetchText(`${BASE}/busquedas?donghua=${encodeURIComponent(consulta)}`),
    fetchText(`${BASE}/busquedas/${consulta.replace(/ /g, '+')}`)
  ]);
  const lista = [];
  for (const card of a.split(/class=["'][^"']*md-card\b/i).slice(1)) {
    const nombre = stripTags((card.match(/class=["'][^"']*md-card-title[^"']*["'][^>]*>([\s\S]*?)<\//i) || [])[1]);
    const url = toAbsoluteUrl((card.match(/<a[^>]+href=["']([^"']+)["']/i) || [])[1], BASE);
    if (nombre && url) lista.push({ nombre, url });
  }
  const patron = /class=["'][^"']*item col-lg-\d[^"']*["'][\s\S]{0,300}?<a\s+href=["']([^"']+)["'][\s\S]{0,300}?<h5[^>]*>([\s\S]*?)<\/h5>/gi;
  let m;
  while ((m = patron.exec(b))) {
    const nombre = stripTags(m[2]);
    const url = toAbsoluteUrl(m[1], BASE);
    if (nombre && url) lista.push({ nombre, url });
  }
  return lista;
}

async function episodio(url, numero) {
  const html = await fetchText(url);
  if (!html) return null;
  const nombre = url.replace(/\/+$/, '').split('/').pop();
  const escaped = nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const directo = new RegExp(`href=["']((?:https?:\\/\\/[^/"']+)?\\/ver\\/${escaped}\\/(\\d+))\\/?["']`, 'gi');
  let d;
  while ((d = directo.exec(html))) {
    if (Number(d[2]) === Number(numero)) return toAbsoluteUrl(d[1], BASE);
  }
  const patron = /class=["'][^"']*md-episode-item[^"']*["'][\s\S]*?<a[^>]+href=["']([^"']+)["']/gi;
  let m;
  while ((m = patron.exec(html))) {
    if (Number((m[1].match(/\/(\d+)\/?$/) || [])[1]) === Number(numero)) return toAbsoluteUrl(m[1], BASE);
  }
  const lista = (html.match(/<ul[^>]*class=["'][^"']*donghua-list[^"']*["'][\s\S]*?<\/ul>/i) || [''])[0];
  const pa = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = pa.exec(lista))) {
    if (Number((stripTags(m[2]).match(/(\d+)\s*$/) || [])[1]) === Number(numero)) return toAbsoluteUrl(m[1], BASE);
  }
  return null;
}

async function enlaces(pagina) {
  const referer = pagina.replace(/ñ/g, '%C3%B1');
  const html = await fetchText(referer);
  if (!html) return [];
  const codigo = unpackPacker(html).replace(/diasfem/g, 'embedsito');
  const lista = [...new Set(codigo.match(/https?:\/\/[^'"\s<>\\]+/g) || [])]
    .filter((u) => !/\.(?:js|css|png|jpe?g|gif|svg|woff2?)(?:\?|$)/i.test(u) && !/mundodonghua\.com|mdnemonicplayer/i.test(u))
    .map((url) => ({ url }));

  const cabeceras = { 'X-Requested-With': 'XMLHttpRequest', Referer: referer, Accept: '*/*' };
  const protea = (codigo.match(/protea_tab[\s\S]*?slug[^"]*"([^"]+)"[\s\S]*?,\s*type/) || [])[1];
  if (protea) {
    const r = await fetchText(`${BASE}/api_donghua.php?slug=${encodeURIComponent(protea)}`, cabeceras);
    const clave = (r.match(/url"\s*:\s*"([^"]+)"/) || [])[1];
    if (clave) {
      const rep = await fetchText(`https://www.mdnemonicplayer.xyz/nemonicplayer/dmplayer.php?key=${encodeURIComponent(clave)}`, cabeceras);
      const id = (rep.match(/video[^"]*"([a-zA-Z0-9]+)"/) || [])[1];
      if (id) lista.push({ url: `https://www.dailymotion.com/embed/video/${id}` });
    }
  }
  const asura = /asura_player/.test(codigo) && (codigo.match(/file[^"]*"([^"]+)"[\s\S]*?type/) || [])[1];
  if (asura) lista.push({ url: asura });
  return lista;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'mundodonghua', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
