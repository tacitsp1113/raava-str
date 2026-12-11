const axios = require('axios');
const { USER_AGENT, decodeBase64Safe, stripTags, toAbsoluteUrl, runAnimeSiteFlow } = require('../anime_helper');

const BASE = 'https://doramasyt.com';

async function fetchPage(url, referer = `${BASE}/`) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: referer },
      timeout: 5500
    });
    const setCookie = res.headers?.['set-cookie'];
    const cookieHeader = Array.isArray(setCookie) ? setCookie.map((c) => c.split(';')[0]).join('; ') : '';
    return { html: typeof res.data === 'string' ? res.data : '', cookies: cookieHeader };
  } catch (_) {
    return { html: '', cookies: '' };
  }
}

async function buscar(consulta) {
  const { html } = await fetchPage(`${BASE}/buscar?q=${encodeURIComponent(consulta)}`);
  if (!html) return [];
  const lista = [];
  const patron = /<li[^>]*class=["'][^"']*\bcol\b[^"']*["'][^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = patron.exec(html))) {
    const nombre = stripTags((m[2].match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1]);
    const url = toAbsoluteUrl(m[1], BASE);
    if (nombre && url) lista.push({ nombre, url });
  }
  return lista;
}

async function episodio(url, numero) {
  const { html, cookies } = await fetchPage(url);
  const lista = (html.match(/class=["'][^"']*caplist[^"']*["'][^>]*data-ajax=["']([^"']+)["']/) || [])[1];
  const token = (html.match(/name=["']csrf-token["']\s+content=["']([^"']+)["']/) || [])[1];
  if (lista && token) {
    try {
      const res = await axios.post(`${BASE}/ajax/caplist/${lista.split('/').pop()}`, `_token=${encodeURIComponent(token)}&p=1`, {
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: url,
          Origin: BASE,
          ...(cookies ? { Cookie: cookies } : {})
        },
        timeout: 5000
      });
      const cap = (res.data?.caps || []).find((c) => Number(c.episodio) === Number(numero));
      if (cap && cap.url) return toAbsoluteUrl(cap.url, BASE);
    } catch (_) {}
  }
  return `${url.replace('-sub-espanol', '').replace('/dorama/', '/ver/').replace(/\/+$/, '')}-episodio-${numero}`;
}

async function enlaces(pagina) {
  const { html } = await fetchPage(pagina);
  if (!html) return [];
  const tareas = [];
  const patron = /data-player=["']([^"']+)["']/gi;
  let m;
  while ((m = patron.exec(html))) {
    const codificado = m[1];
    const destino = decodeBase64Safe(codificado);
    if (/^https?:\/\//i.test(destino)) {
      tareas.push(Promise.resolve({ url: destino.replace(/^https?:\/\/monoschinos2\.com\/reproductor\?url=/, '') }));
    } else {
      tareas.push(
        fetchPage(`${BASE}/reproductor?video=${encodeURIComponent(codificado)}`, pagina).then(({ html: h }) => {
          const src = (h.match(/<iframe[^>]+src=["']([^"']+)["']/i) || [])[1];
          return src ? { url: toAbsoluteUrl(src, BASE) } : null;
        })
      );
    }
  }
  return (await Promise.all(tareas)).filter(Boolean);
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return runAnimeSiteFlow(
    { providerId: 'doramasyt', buscar, episodio, enlaces, allowOkRu: true },
    tmdbId,
    mediaType,
    season,
    episode
  );
}

module.exports = { getStreams };
