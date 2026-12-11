const axios = require('axios');
const { USER_AGENT, decodeHtmlEntities, stripTags, toAbsoluteUrl, runAnimeSiteFlow } = require('../anime_helper');

const NUEVO = 'https://ww1.henaojara.net';
const CLASICO = 'https://henaojara.com';
const EVITAR = /mega\.nz|mega\.co|hqq|netuplayer|krakenfiles|hj\.henaojara\.com|streamhj\.top/i;

async function fetchText(url, referer = `${NUEVO}/`) {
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

async function buscarNuevo(consulta) {
  const html = await fetchText(`${NUEVO}/animes?buscar=${encodeURIComponent(consulta).replace(/%20/g, '+')}`, `${NUEVO}/`);
  const lista = [];
  for (const art of html.split(/<article\b/i).slice(1)) {
    const href = ((art.match(/<a[^>]+href=["']([^"']+)["']/i) || [])[1] || '').replace(/^\.\//, '/');
    if (!/^\/anime\//.test(href)) continue;
    const nombre = stripTags((art.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1]) || decodeHtmlEntities((art.match(/<img[^>]+alt=["']([^"']+)["']/i) || [])[1] || '');
    const clase = stripTags((art.match(/<figure[\s\S]*?<a[^>]*>[\s\S]*?<b[^>]*>([\s\S]*?)<\/b>/i) || [])[1]);
    if (nombre) {
      lista.push({
        nombre: /pel.cula/i.test(clase) && !/pel.cula|movie/i.test(nombre) ? `${nombre} Pelicula` : nombre,
        url: `${NUEVO}${href}`
      });
    }
  }
  return lista;
}

async function buscarClasico(consulta) {
  const html = await fetchText(`${CLASICO}/?s=${encodeURIComponent(consulta).replace(/%20/g, '+')}`, `${CLASICO}/`);
  const zona = (html.match(/class=["'][^"']*MovieList[\s\S]*?<\/ul>/i) || [''])[0];
  const lista = [];
  for (const li of zona.split(/<li\b/i).slice(1)) {
    const href = (li.match(/<a[^>]+href=["']([^"']+)["']/i) || [])[1];
    const nombre = stripTags((li.match(/class=["'][^"']*Title[^"']*["'][^>]*>([\s\S]*?)<\//i) || li.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i) || [])[1]);
    if (href && nombre) lista.push({ nombre, url: toAbsoluteUrl(href, CLASICO) });
  }
  return lista;
}

async function buscar(consulta) {
  const [a, b] = await Promise.all([buscarNuevo(consulta), buscarClasico(consulta)]);
  return a.concat(b);
}

async function episodio(url, numero) {
  if (url.startsWith(NUEVO)) {
    const nombre = url.replace(/\/+$/, '').split('/').pop();
    return `${NUEVO}/ver/${nombre}-${numero}`;
  }
  const html = await fetchText(url, `${CLASICO}/`);
  let otro = null;
  const patron = /href=["']([^"']*?-(\d+)x(\d+)\/?)["']/gi;
  let m;
  while ((m = patron.exec(html))) {
    if (Number(m[3]) !== Number(numero)) continue;
    if (Number(m[2]) === 1) return toAbsoluteUrl(m[1], CLASICO);
    if (!otro) otro = toAbsoluteUrl(m[1], CLASICO);
  }
  return otro || (Number(numero) === 1 ? url : null);
}

function hexToText(hex) {
  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
  }
  return out;
}

async function enlacesNuevo(pagina) {
  let actual = pagina;
  let html = await fetchText(actual, `${NUEVO}/`);
  if (!/data-encrypt|data-dwn/.test(html)) {
    const sinNumero = pagina.replace(/-\d+$/, '');
    if (sinNumero !== pagina) {
      const otra = await fetchText(sinNumero, `${NUEVO}/`);
      if (/data-encrypt|data-dwn/.test(otra)) {
        html = otra;
        actual = sinNumero;
      }
    }
  }
  const urls = [];
  const cifrado = (html.match(/class=["'][^"']*\bopt\b[^"']*["'][^>]*data-encrypt=["']([^"']+)["']/i) || html.match(/data-encrypt=["']([^"']+)["']/i) || [])[1];
  if (cifrado) {
    try {
      const res = await axios.post(`${NUEVO}/hj`, `acc=opt&i=${encodeURIComponent(cifrado)}`, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: '*/*',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: actual
        },
        timeout: 5000
      });
      const servidores = typeof res.data === 'string' ? res.data : '';
      const patron = /encrypt=["']([0-9a-fA-F]+)["']/g;
      let m;
      while ((m = patron.exec(servidores))) urls.push(hexToText(m[1]));
    } catch (_) {}
  }
  const descargas = (html.match(/data-dwn=["']([^"']+)["']/i) || [])[1];
  if (descargas) {
    try {
      for (const u of JSON.parse(decodeHtmlEntities(descargas))) urls.push(u);
    } catch (_) {}
  }
  return urls.filter((u) => /^https?:\/\//i.test(u) && !EVITAR.test(u)).map((url) => ({ url, referer: `${NUEVO}/` }));
}

async function enlacesClasico(pagina) {
  const html = await fetchText(pagina, `${CLASICO}/`);
  const tareas = [];
  const patron = /class=["'][^"']*TPlayerTb[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
  let m;
  while ((m = patron.exec(html))) {
    const contenido = decodeHtmlEntities(m[1]);
    const marco = (contenido.match(/<iframe[^>]+src=["']([^"']+)["']/i) || [])[1];
    if (!marco) continue;
    const url = toAbsoluteUrl(marco, pagina);
    tareas.push((async () => {
      let real = url;
      if (/henaojara\./i.test(url)) {
        const inner = await fetchText(url, pagina);
        const m2 = inner.match(/<iframe[^>]+src=["']([^"']+)["']/i) || inner.match(/location\.href\s*=\s*["']([^"']+)["']/i);
        if (m2) real = toAbsoluteUrl(m2[1], url);
      }
      return real && !EVITAR.test(real) && !/multiplayer/i.test(real) ? { url: real, referer: `${CLASICO}/` } : null;
    })().catch(() => null));
  }
  return (await Promise.all(tareas)).filter(Boolean);
}

async function enlaces(pagina) {
  return pagina.startsWith(NUEVO) ? enlacesNuevo(pagina) : enlacesClasico(pagina);
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'henaojara', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
