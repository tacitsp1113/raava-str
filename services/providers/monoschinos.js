const axios = require('axios');
const { USER_AGENT, decodeBase64Safe, decodeHtmlEntities, stripTags, toAbsoluteUrl, runAnimeSiteFlow } = require('../anime_helper');

const NUEVO = 'https://vww.monoschinos2.net';
const VIEJO = 'https://monoschinos.st';

function isNuevo(url) {
  try { return new URL(url).hostname === new URL(NUEVO).hostname; } catch (_) { return false; }
}

async function fetchText(url, referer = `${NUEVO}/`) {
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

async function postAjax(body, referer) {
  try {
    const res = await axios.post(`${NUEVO}/ajax_pagination`, body, {
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: referer
      },
      timeout: 5000
    });
    return typeof res.data === 'string' ? res.data : '';
  } catch (_) {
    return '';
  }
}

async function buscarNuevo(consulta) {
  const html = await fetchText(`${NUEVO}/animes?buscar=${encodeURIComponent(consulta)}`, `${NUEVO}/`);
  const lista = [];
  const patron = /ficha_efecto["'][^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = patron.exec(html))) {
    const nombre = decodeHtmlEntities((m[1].match(/title=["']([^"']*)["']/) || [])[1] || '')
      .replace('Ver Anime', '')
      .replace('Online Gratis', '')
      .trim();
    const href = (m[1].match(/href=["']([^"']*)["']/) || [])[1];
    if (nombre && href) lista.push({ nombre, url: toAbsoluteUrl(href.replace(/^\.\//, '/'), NUEVO) });
  }
  return lista;
}

async function buscarViejo(consulta) {
  const html = await fetchText(`${VIEJO}/buscar?q=${encodeURIComponent(consulta)}`, `${VIEJO}/`);
  const lista = [];
  const patron = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>[\s\S]{0,300}?<h3[^>]*>([\s\S]*?)<\/h3>/gi;
  let m;
  while ((m = patron.exec(html))) {
    const url = toAbsoluteUrl(m[1], VIEJO);
    const nombre = stripTags(m[2]);
    if (nombre && url) lista.push({ nombre, url });
  }
  return lista;
}

async function buscar(consulta) {
  const [a, b] = await Promise.all([buscarNuevo(consulta), buscarViejo(consulta)]);
  return a.concat(b);
}

async function episodio(url, numero) {
  if (!isNuevo(url)) {
    return `${url.replace('-sub-espanol', '').replace('/anime/', '/ver/').replace(/\/+$/, '')}-episodio-${numero}`;
  }
  const html = await fetchText(url, `${NUEVO}/`);
  const i = (html.match(/data-i=["']([^"']+)["']/) || [])[1];
  const u = (html.match(/data-u=["']([^"']+)["']/) || [])[1];
  if (!i || !u) return null;

  for (let pagina = 1; pagina <= 5; pagina++) {
    const lista = await postAjax(`acc=episodes&i=${encodeURIComponent(i)}&u=${encodeURIComponent(u)}&p=${pagina}`, url);
    const articulos = lista.match(/<article>[\s\S]*?<\/article>/gi) || [];
    if (!articulos.length) break;
    for (const art of articulos) {
      const href = (art.match(/href=["']([^"']+)["']/) || [])[1];
      const n = Number((art.match(/alt=["'][^"']*(?:episodio|capitulo)\s*(\d+)/i) || [])[1]);
      if (href && n === Number(numero)) return toAbsoluteUrl(href, NUEVO);
    }
  }
  return null;
}

async function enlaces(pagina) {
  const nuevo = isNuevo(pagina);
  const html = await fetchText(pagina, `${nuevo ? NUEVO : VIEJO}/`);
  if (!html) return [];

  const urls = [];
  let source = html;
  if (nuevo) {
    const directos = /target=["']_blank["']\s+href=["'](https?:\/\/[^"']+)["']/gi;
    let d;
    while ((d = directos.exec(html))) urls.push(d[1]);
    const cifrado = (html.match(/data-encrypt=["']([^"']+)["']/) || [])[1];
    source = cifrado ? await postAjax(`acc=opt&i=${encodeURIComponent(cifrado)}`, pagina) : '';
  }

  const patron = /data-player=["']([^"']+)["']/gi;
  let m;
  while ((m = patron.exec(source))) {
    const destino = decodeBase64Safe(m[1]).replace(/^https?:\/\/monoschinos2\.com\/reproductor\?url=/, '');
    if (/^https?:\/\//i.test(destino)) urls.push(destino);
  }
  return [...new Set(urls)].filter((u) => !/rpmplayer\./i.test(u)).map((url) => ({ url }));
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'monoschinos', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
